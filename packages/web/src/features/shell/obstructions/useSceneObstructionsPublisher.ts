import { useEffect, type RefObject } from "react";

import {
  obstructionsFromRects,
  useSceneObstructionsStore,
  type SceneObstructions,
  type SceneRect,
} from "./sceneObstructions";

import { SCENE_CHROME_ATTR, SCENE_ZONE_ATTR, type SceneChromeId, type SceneZoneId } from "@/features/shell/zones/sceneZones";
import { cancelAnimationFrame, requestAnimationFrame } from "@/shared/lib/timers";
import { SCENE_OBSTRUCTION_ATTR } from "@/shared/ui/sceneObstructionAttr";

/** Marks the zones grid's rows, for measuring. */
export const SCENE_ROW_ATTR = "data-scene-row";

const relativeTo = (host: DOMRect, element: Element | null): SceneRect | null => {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return { x: rect.left - host.left, y: rect.top - host.top, width: rect.width, height: rect.height };
};

/** The zones of the top row, the timeline band and the bottom row: their chrome is measured card by card (#206). */
const CARD_ZONES: readonly SceneZoneId[] = ["top-left", "top-right", "timeline", "bottom-left", "bottom-right"];

/**
 * Chrome that is not part of what a frame must stay clear of: the run notice
 * ("Added 393 nodes") shows for a few seconds after the very run a frame
 * answers, so a frame that made room for it would sit low and off centre once
 * it is gone.
 */
const PASSING_CHROME: readonly SceneChromeId[] = ["run-feedback"];

/** What covers the Scene from outside its zones grid: whatever carries the mark, and a floated Panel (dockview's own box). */
const OUTSIDE_COVER = `[${SCENE_OBSTRUCTION_ATTR}], .dv-resize-container`;

/** The elements a frame stays clear of card by card: the chrome's own, and whatever else opts in. */
const cardElements = (root: HTMLElement): Element[] => {
  const zone = (id: string) => root.querySelector(`[${SCENE_ZONE_ATTR}="${id}"]`);
  const chrome = CARD_ZONES.flatMap((id) => [...(zone(id)?.querySelectorAll(`[${SCENE_CHROME_ATTR}]`) ?? [])])
    .filter((element) => !PASSING_CHROME.includes(element.getAttribute(SCENE_CHROME_ATTR) as SceneChromeId))
    .flatMap((element) => [...element.children]);
  // Anything over the Scene that sits outside the zones grid (a drawer, its pane): it says so itself.
  const marked = [...root.ownerDocument.querySelectorAll(OUTSIDE_COVER)];
  return [...chrome, ...marked];
};

const measure = (root: HTMLElement, cards: readonly Element[]) => {
  const host = root.getBoundingClientRect();
  const zone = (id: string) => root.querySelector(`[${SCENE_ZONE_ATTR}="${id}"]`);
  const rightDockZone = zone("right-dock");
  return obstructionsFromRects({
    cards: cards.map((element) => relativeTo(host, element)).filter((rect): rect is SceneRect => rect !== null),
    scene: { width: host.width, height: host.height },
    topRow: relativeTo(host, root.querySelector(`[${SCENE_ROW_ATTR}="top"]`)),
    timeline: relativeTo(host, zone("timeline")),
    bottomRow: relativeTo(host, root.querySelector(`[${SCENE_ROW_ATTR}="bottom"]`)),
    rightDock: [...(rightDockZone?.querySelectorAll("[data-dock-item]") ?? [])]
      .map((element) => relativeTo(host, element))
      .filter((rect): rect is SceneRect => rect !== null),
  });
};

/** Whether a DOM change adds, removes or re-marks an element that opts in with `SCENE_OBSTRUCTION_ATTR`. */
const touchesMarkedElement = (record: MutationRecord): boolean => {
  if (record.type === "attributes") return true;
  const carriesMark = (node: Node) => {
    if (node.nodeType !== 1) return false;
    const element = node as Element;
    return element.matches(OUTSIDE_COVER) || element.querySelector(OUTSIDE_COVER) !== null;
  };
  return [...record.addedNodes].some(carriesMark) || [...record.removedNodes].some(carriesMark);
};

/**
 * Keeps `useSceneObstructionsStore` in step with the chrome: on any resize of
 * the scene, its rows or a card, on any change inside the docks (a card
 * mounted, collapsed, dragged or resized), and when an element marked
 * `SCENE_OBSTRUCTION_ATTR` appears, goes or changes size anywhere in the
 * document (#206), batched to one measure per frame.
 */
export const useSceneObstructionsPublisher = (rootRef: RefObject<HTMLElement | null>) => {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const setObstructions = useSceneObstructionsStore.getState().setObstructions;

    // The cards being watched for a resize: a card can change size inside a
    // zone that keeps its own (the layout pill in its `1fr` column), and a
    // marked element is in no zone at all. Brought up to date at each measure.
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => schedule()) : null;
    // A floated Panel is dragged without changing size: its place is its style.
    const moved = typeof MutationObserver !== "undefined" ? new MutationObserver(() => schedule()) : null;
    let watched = new Set<Element>();
    const watchCards = (cards: readonly Element[]) => {
      const next = new Set(cards);
      for (const element of next) {
        if (!watched.has(element) && element.matches(OUTSIDE_COVER)) moved?.observe(element, { attributes: true, attributeFilter: ["style"] });
      }
      if (!resize) {
        watched = next;
        return;
      }
      for (const element of watched) if (!next.has(element)) resize.unobserve(element);
      for (const element of next) if (!watched.has(element)) resize.observe(element);
      watched = next;
    };

    // What this publisher last put in the store, so it only ever takes back its own.
    let published: SceneObstructions | null = null;
    let frame: number | null = null;
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        // A root that has left the document measures as an empty box. It says
        // nothing: the drawer and the Blueprint's dock place themselves from
        // `top` and `bottom`, and zeros put them over the top row.
        if (!root.isConnected) return;
        const cards = cardElements(root);
        watchCards(cards);
        setObstructions(measure(root, cards));
        published = useSceneObstructionsStore.getState().obstructions;
      });
    };
    schedule();

    const observers: Array<{ disconnect: () => void }> = [];
    if (moved) observers.push(moved);
    if (resize) {
      resize.observe(root);
      root.querySelectorAll(`[${SCENE_ROW_ATTR}], [${SCENE_ZONE_ATTR}]`).forEach((element) => resize.observe(element));
      observers.push(resize);
    }
    if (typeof MutationObserver !== "undefined") {
      const mutations = new MutationObserver(schedule);
      for (const id of ["right-dock", "timeline"]) {
        const element = root.querySelector(`[${SCENE_ZONE_ATTR}="${id}"]`);
        if (element) mutations.observe(element, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class"] });
      }
      observers.push(mutations);
      // Marked elements come and go outside the zones grid. Only a change that
      // touches one asks for a measure: this sees every child-list change in
      // the document, and most have nothing to do with the Scene's chrome.
      const marks = new MutationObserver((records) => {
        if (records.some(touchesMarkedElement)) schedule();
      });
      marks.observe(root.ownerDocument.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [SCENE_OBSTRUCTION_ATTR],
      });
      observers.push(marks);
    }

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observers.forEach((observer) => observer.disconnect());
      // Only its own measure: a second chrome mounted meanwhile (the app's
      // tree replaced in development) keeps what it published.
      if (useSceneObstructionsStore.getState().obstructions === published) setObstructions(null);
    };
  }, [rootRef]);
};
