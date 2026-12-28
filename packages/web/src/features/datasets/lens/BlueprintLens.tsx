import { RotateCcw, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import {
  ArrowChip,
  ArrowLine,
  HALO,
  KindButton,
  LENS_KEY_ATTR,
  lensFocusKey,
  Territories,
  type KindHandlers,
} from "./BlueprintMarks";
import {
  BLUEPRINT_CONTROLS_WIDTH,
  blueprintControlsTop,
  type BlueprintCorner,
  blueprintCornerArea,
  emptiestCorner,
} from "./blueprintPlacement";
import { ExportRdfMenu } from "./ExportRdfMenu";
import { LENS_COPY } from "./lensCopy";
import { LensDock } from "./LensDock";
import { lensMap } from "./lensGeometry";
import {
  followRenames,
  lensEmphasis,
  lensFoldId,
  lensKindKey,
  lensMembers,
  readLensArrowId,
  resolveLensFocus,
  type LensKind,
  type LensLayout,
  type LensMembers,
  type LensRenames,
  type ResolvedLensFocus,
} from "./lensModel";
import { lensSceneInput, readScreenPositions } from "./lensScene";
import { useLensStore, type LensFocus } from "./lensStore";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import {
  selectInactiveLinkKinds,
  selectInactiveNodeKinds,
  useOntologyQueryStore,
} from "@/entities/ontology/store/ontologyQueryStore";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useDatasetRows } from "@/features/datasets/drawer/datasetRows";
import { useSceneObstructionsStore, type SceneRect } from "@/features/shell/obstructions/sceneObstructions";
import { cn } from "@/shared/lib/utils";

/** The Scene's size before it has been measured (and under a test DOM, which has no layout). */
const FALLBACK_SIZE = { width: 960, height: 640 };
/** The strip along the top of the Blueprint for its title and controls, in px. */
export const CONTROLS_HEIGHT = 40;
/** How far one arrow key moves a kind, in px (Shift: four times as far). */
const KEY_STEP = 24;
/** How far the pointer goes on a kind before a press becomes a drag, in px. */
const DRAG_THRESHOLD = 4;

const sameFocus = (a: LensFocus | null, b: LensFocus | null): boolean =>
  a === b || (a !== null && b !== null && a.type === b.type && a.sourceId === b.sourceId && a.key === b.key);

const ARROW_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * The Blueprint (#159): the Scene folded into its kinds, drawn straight onto the live graph with
 * no card behind it, across all of the Scene the chrome leaves free. The Scene stays in reach
 * everywhere the map draws nothing: only its kinds, chips, lines and controls take the pointer,
 * and the wheel over them still zooms the camera.
 *
 * One territory per Dataset (the owner's territory look: a soft region in the Dataset's tone with
 * a boundary line), a circle per kind and an arrow per relation, styled by meaning, laid out by a
 * force layout that starts from the Scene's own arrangement (`lensLayout`) and chips placed where
 * they cover nothing (`placeChips`), shown only while lit. Pointing at a kind or arrow lights it,
 * dims the rest, shows its chips and previews its nodes in the Scene; dragging a kind (or the
 * arrow keys on it) moves it, and the others settle around it. A click on a kind or arrow hides it
 * from the Scene or shows it again; its context menu opens the lens dock (`LensDock`) on it. The Blueprint reads the Scene and changes nothing in it; the dock's Query it is its one
 * way to add a Query.
 */
export const BlueprintLens = () => {
  const open = useLensStore((state) => state.open);
  return open ? <LensLayer /> : null;
};

const sizeOf = (element: HTMLElement | null): { width: number; height: number } => {
  const rect = element?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? { width: rect.width, height: rect.height } : FALLBACK_SIZE;
};

/** The Blueprint spans the entire screen/canvas: full width and full height. */
export const blueprintArea = (size: { width: number; height: number }): SceneRect => ({
  x: 0,
  y: 0,
  width: size.width,
  height: size.height,
});

/** The wheel over the map zooms the Scene, as it would over the canvas: the map is in the Scene. */
const forwardWheelToScene = (event: WheelEvent) => {
  const canvas = document.querySelector<HTMLElement>('[data-scene-canvas="true"]');
  if (!canvas) return;
  event.preventDefault();
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      deltaZ: event.deltaZ,
      deltaMode: event.deltaMode,
      clientX: event.clientX,
      clientY: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
    }),
  );
};

type ScreenPositions = ReadonlyMap<string, { x: number; y: number }> | undefined;

/** The same nodes at the same spots: a re-read that changes nothing keeps the map as it is. */
const samePositions = (a: ScreenPositions, b: ScreenPositions): boolean => {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const [id, at] of a) {
    const other = b.get(id);
    if (!other || other.x !== at.x || other.y !== at.y) return false;
  }
  return true;
};

/** The Scene's nodes (and links) behind what is pointed at, for the Scene's preview. */
const previewOf = (members: LensMembers, target: LensFocus): { nodeIds: string[]; linkKeys: string[] } | null => {
  if (target.type === "kind") {
    const nodeIds = members.kinds.get(lensKindKey({ sourceId: target.sourceId, key: target.key }));
    return nodeIds ? { nodeIds, linkKeys: [] } : null;
  }
  return members.arrows.get(target.key) ?? null;
};

const LensLayer = () => {
  const rootRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const rows = useDatasetRows();
  const brain = useGraphStore((state) => state.brain);
  const sourceIndex = useGraphStore((state) => state.sourceIndex);
  const imported = useImportedDatasetStore((state) => state.datasets);
  const focus = useLensStore((state) => state.focus);
  const pins = useLensStore((state) => state.pins);
  const inactiveNodeKinds = useQueryProjection(selectInactiveNodeKinds);
  const inactiveLinkKinds = useQueryProjection(selectInactiveLinkKinds);
  const setNodeKindActive = useOntologyQueryStore((s) => s.setNodeKindActive);
  const setLinkKindActive = useOntologyQueryStore((s) => s.setLinkKindActive);
  // A query running means the Scene is still being made. A correction's re-read takes its
  // Dataset's nodes out of the Scene and runs its queries again to put them back
  // (`rerunStructuralQueries`): until they are back, what the dock is on is missing, not gone.
  const settling = useQueryRunStore((state) => Object.keys(state.runningHandles).length > 0);

  // The Scene's size, followed as the window changes.
  const [size, setSize] = useState(FALLBACK_SIZE);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () =>
      setSize((current) => {
        const next = sizeOf(root);
        return next.width === current.width && next.height === current.height ? current : next;
      });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  // Recomputed from the Scene whenever what is in it changes, and when a Dataset is read again
  // (a correction replaces its Blueprint), so a changed meaning restyles its arrow.
  const scene = useMemo(
    () => lensSceneInput({ brain, sourceIndex, rows, blueprintOf: (datasetId) => imported.get(datasetId)?.blueprint }),
    [brain, sourceIndex, rows, imported],
  );
  const members = useMemo(() => lensMembers(scene), [scene]);

  // Where the nodes are on screen, for the arrangement the map starts from: read when the
  // Blueprint is shown and after each change to the Scene, never per frame. A layout effect, so
  // the first paint already has them.
  const [screen, setScreen] = useState<{ positions: ScreenPositions } | null>(null);
  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const positions = readScreenPositions(scene.nodes.map((node) => node.id), element);
    setScreen((current) => (current && samePositions(current.positions, positions) ? current : { positions }));
  }, [scene]);

  // The Blueprint spans the entire screen/canvas.
  const area = useMemo(() => blueprintArea(size), [size]);
  const mapWidth = area.width;
  const mapHeight = Math.max(0, area.height - CONTROLS_HEIGHT);

  // Drawn across the whole canvas, but laid out in a part of it: the quarter of the Scene the
  // graph leaves emptiest (`blueprintPlacement.ts`), so the map sits beside the graph instead of
  // over it. Chosen once when the Blueprint is shown, from where the nodes were then, and kept
  // while it stays shown so the map never jumps as the Scene changes; a resize fits it again in
  // the same corner. In the map's own coordinates, under its controls.
  const chrome = useSceneObstructionsStore((state) => state.obstructions);
  const controlsTop = blueprintControlsTop(chrome, CONTROLS_HEIGHT);
  const [corner, setCorner] = useState<BlueprintCorner | null>(null);
  useLayoutEffect(() => {
    if (corner === null && screen !== null) setCorner(emptiestCorner({ size, chrome, positions: screen.positions }));
  }, [corner, screen, size, chrome]);
  const frame = useMemo(() => {
    const box = blueprintCornerArea({ size, chrome, corner: corner ?? "top-right" });
    // The controls row sits at the top of the canvas, not in the corner: the frame keeps the box's
    // full height, moved up by the row only as far as the map's own top allows.
    const y = Math.min(Math.max(0, box.y - CONTROLS_HEIGHT), Math.max(0, mapHeight - box.height));
    const height = Math.min(box.height, mapHeight);
    // Where the box runs under the controls, it starts below them. `controlsTop` is the row's top on
    // the canvas, and so its bottom in the map's own coordinates.
    const under = box.x < BLUEPRINT_CONTROLS_WIDTH ? Math.max(0, controlsTop - y) : 0;
    return { x: box.x, y: y + under, width: box.width, height: Math.max(0, height - under) };
  }, [size, chrome, corner, mapHeight, controlsTop]);
  const pinned = useMemo(
    () => new Map(Object.entries(pins).map(([key, pin]) => [key, { x: pin.x * mapWidth, y: pin.y * mapHeight }] as const)),
    [pins, mapWidth, mapHeight],
  );
  const map = useMemo(
    () => lensMap({ ...scene, screen: screen?.positions, width: mapWidth, height: mapHeight, frame, pins: pinned }),
    [scene, screen, mapWidth, mapHeight, frame, pinned],
  );
  const { layout, geometry, names, sides } = map;
  const resolved = useMemo(() => (focus ? resolveLensFocus(layout, focus) : null), [layout, focus]);

  // What the dock shows: what its focus names on the map now; while the Scene is still being made
  // and that is missing, where it was last found, so the dock (and the reader's place in it, and
  // its Mapping panel's "Reading…") stays through a correction's re-read.
  const shownDock = useRef<{ layout: LensLayout; resolved: ResolvedLensFocus } | null>(null);
  const dock = resolved ? { layout, resolved } : focus && settling ? shownDock.current : null;
  useLayoutEffect(() => {
    shownDock.current = dock;
  });

  // Each imported Dataset's renames, by its Scene source id: a correction that renames what the
  // dock is on changes the name the Scene knows it by.
  const renames = useMemo(() => {
    const bySource = new Map<string, LensRenames>();
    for (const row of rows) {
      const mapping = row.datasetId ? imported.get(row.datasetId)?.fileMapping : undefined;
      if (mapping) bySource.set(row.sourceId, mapping.readings);
    }
    return bySource;
  }, [rows, imported]);
  const seenRenames = useRef(renames);

  // ---- Pointing: what the pointer (or keyboard focus) is on lights up, the rest dims ----------
  const [pointed, setPointed] = useState<LensFocus | null>(null);
  /**
   * Set while the lens moves keyboard focus itself (back to the map as the dock goes): that is not
   * the reader pointing at anything, so it lights nothing. A focus nobody pointed would otherwise
   * keep the map dimmed around it, and its nodes previewed over a Query it's own result, until a blur.
   */
  const movingFocus = useRef(false);
  const moveFocus = useCallback((element: HTMLElement | null | undefined, options?: FocusOptions) => {
    if (!element) return;
    movingFocus.current = true;
    try {
      element.focus(options);
    } finally {
      movingFocus.current = false;
    }
  }, []);
  const point = useCallback((target: LensFocus) => {
    if (movingFocus.current) return;
    setPointed((current) => (sameFocus(current, target) ? current : target));
  }, []);
  const leave = useCallback((target: LensFocus) => setPointed((current) => (sameFocus(current, target) ? null : current)), []);
  const lit = useMemo(() => lensEmphasis(layout, pointed ?? focus), [layout, pointed, focus]);

  // What is pointed at is previewed in the Scene under the map, as a console line's row is.
  useEffect(() => {
    const target = pointed ? previewOf(members, pointed) : null;
    if (!target) return;
    useOntologyPreviewStore.getState().setPreview(target.nodeIds, target.linkKeys);
    return () => useOntologyPreviewStore.getState().clearPreview();
  }, [pointed, members]);

  /** The focus a kind or arrow toggles: pressing the focused one closes the dock. */
  const press = useCallback((target: LensFocus) => {
    const { focus: current, setFocus } = useLensStore.getState();
    setFocus(sameFocus(current, target) ? null : target);
  }, []);

  // ---- Moving kinds ---------------------------------------------------------------------------
  const dragRef = useRef<{ pointerId: number; key: string; from: { x: number; y: number }; x: number; y: number; moved: boolean } | null>(
    null,
  );
  /** A drag ends with a click on the kind it moved: that click must not hide or show it. */
  const draggedRef = useRef(false);
  const [dragging, setDragging] = useState<string | null>(null);

  /** Pins a kind where it was put, as a share of the map, kept inside it. */
  const pinKind = useCallback(
    (key: string, at: { x: number; y: number }) => {
      if (mapWidth <= 0 || mapHeight <= 0) return;
      const x = Math.min(1, Math.max(0, at.x / mapWidth));
      const y = Math.min(1, Math.max(0, at.y / mapHeight));
      useLensStore.getState().setPin(key, { x, y });
    },
    [mapWidth, mapHeight],
  );

  const onToggleRelation = useCallback(
    (relation: string) => {
      setLinkKindActive(relation, inactiveLinkKinds.has(relation));
    },
    [inactiveLinkKinds, setLinkKindActive],
  );

  const handlers: KindHandlers = useMemo(
    () => ({
      onPoint: point,
      onLeave: leave,
      onPress: press,
      onToggleActive: (kind) => {
        if (draggedRef.current) {
          draggedRef.current = false;
          return;
        }
        setNodeKindActive(kind.key, inactiveNodeKinds.has(kind.key));
      },
      onPointerDown: (kind: LensKind, event: PointerEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        draggedRef.current = false;
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        dragRef.current = {
          pointerId: event.pointerId,
          key: lensKindKey(kind),
          from: { x: kind.x, y: kind.y },
          x: event.clientX,
          y: event.clientY,
          moved: false,
        };
      },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        if (!drag.moved) {
          drag.moved = true;
          setDragging(drag.key);
        }
        pinKind(drag.key, { x: drag.from.x + dx, y: drag.from.y + dy });
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) return;
        event.stopPropagation();
        dragRef.current = null;
        if (drag.moved) {
          draggedRef.current = true;
          setDragging(null);
        }
      },
      onKeyDown: (kind: LensKind, event: KeyboardEvent<HTMLButtonElement>) => {
        const direction = ARROW_KEYS[event.key];
        if (!direction || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
        pinKind(lensKindKey(kind), { x: kind.x + direction[0] * step, y: kind.y + direction[1] * step });
      },
    }),
    [point, leave, press, pinKind, inactiveNodeKinds, setNodeKindActive],
  );

  // The wheel over the map zooms the Scene (a native listener: React's wheel listener is passive).
  useEffect(() => {
    const element = mapRef.current;
    if (!element) return;
    element.addEventListener("wheel", forwardWheelToScene, { passive: false });
    return () => element.removeEventListener("wheel", forwardWheelToScene);
  }, []);

  // ---- Keyboard focus ------------------------------------------------------------------------
  const buttonFor = useCallback((key: string): HTMLElement | undefined => {
    const buttons = rootRef.current?.querySelectorAll<HTMLElement>(`[${LENS_KEY_ATTR}]`) ?? [];
    return Array.from(buttons).find((button) => button.getAttribute(LENS_KEY_ATTR) === key);
  }, []);

  /** Keyboard focus to the Blueprint itself: its first kind, else the Blueprint. */
  const focusLens = useCallback(() => {
    const root = rootRef.current;
    moveFocus(root?.querySelector<HTMLElement>(`[${LENS_KEY_ATTR}]`) ?? root, { preventScroll: true });
  }, [moveFocus]);

  // A correction can rename what the dock is on (a kind's key is its name in the Scene): follow the
  // new name. A re-read can give the dock's arrow a new id (its ends swap when a meaning gains or
  // loses a direction): follow it. While the Scene is still being made, what the dock is on may be
  // missing for a moment (a re-read takes the Dataset's nodes out and puts them back): keep the
  // dock. Once the Scene is made and it is really gone, close the dock and bring keyboard focus
  // back to the map.
  useLayoutEffect(() => {
    const before = seenRenames.current;
    seenRenames.current = renames;
    if (!focus) return;
    const renamed = followRenames(focus, before.get(focus.sourceId), renames.get(focus.sourceId));
    if (renamed !== focus) {
      useLensStore.getState().setFocus(renamed);
      return;
    }
    if (!resolved) {
      if (settling) return;
      const hadFocus =
        !document.activeElement ||
        document.activeElement === document.body ||
        rootRef.current?.querySelector('[role="dialog"]')?.contains(document.activeElement);
      useLensStore.getState().setFocus(null);
      if (hadFocus) focusLens();
      return;
    }
    const next = resolved.focus;
    if (next.key !== focus.key || next.sourceId !== focus.sourceId) useLensStore.getState().setFocus(next);
  }, [focus, resolved, renames, settling, focusLens]);

  /** Gives focus back to the button a dock was opened from (the fold, for a relation inside one). */
  const returnFocus = useCallback(
    (closed: LensFocus) => {
      const arrow = closed.type === "relation" ? readLensArrowId(closed.key) : null;
      const fold =
        arrow?.type === "relation"
          ? lensFocusKey({ sourceId: arrow.from.sourceId, type: "relation", key: lensFoldId(arrow.from) })
          : null;
      const button = buttonFor(lensFocusKey(closed)) ?? (fold ? buttonFor(fold) : undefined);
      if (button) moveFocus(button);
      else focusLens();
    },
    [buttonFor, focusLens, moveFocus],
  );

  const moved = Object.keys(pins).length > 0;

  return (
    <section
      ref={rootRef}
      aria-label={LENS_COPY.lens}
      tabIndex={-1}
      data-blueprint-lens=""
      // `overflow-clip`, not `overflow-hidden`: a clip is no scroll container, so focusing a kind
      // near an edge can't scroll the layer (and shift the map and the dock with it).
      className="pointer-events-none absolute inset-0 overflow-clip focus:outline-none"
    >
      {/* No card: the map is drawn straight onto the Scene across the entire canvas. */}
      <div
        ref={mapRef}
        data-blueprint-map=""
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute inset-0 z-[15] select-none text-foreground"
        style={{ width: area.width, height: area.height }}
      >
        <div
          data-blueprint-controls=""
          className="absolute inset-x-0 flex items-center gap-2 px-3"
          style={{ top: controlsTop, height: CONTROLS_HEIGHT }}
        >
          <span className={cn("font-mono text-xs uppercase tracking-[0.14em] text-muted-foreground", HALO)}>
            {LENS_COPY.lens}
          </span>
          <span id={hintId} className="sr-only">
            {LENS_COPY.kindMoveHint}
          </span>
          {moved ? (
            <button
              type="button"
              onClick={() => {
                // The control goes once nothing is moved: keyboard focus goes on to the map.
                useLensStore.getState().clearPins();
                focusLens();
              }}
              className="pointer-events-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card/90 px-2.5 text-caption text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-9"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              {LENS_COPY.resetLayout}
            </button>
          ) : null}
          <ExportRdfMenu datasets={layout.datasets} />
          <button
            type="button"
            aria-label={LENS_COPY.hide}
            onClick={() => useLensStore.getState().setOpen(false)}
            className="pointer-events-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-card/90 text-muted-foreground shadow-sm transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-9 max-sm:w-9"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </div>

        <div data-blueprint-marks="" className="absolute inset-x-0" style={{ top: CONTROLS_HEIGHT, height: mapHeight }}>
          <svg aria-hidden="true" width={mapWidth} height={mapHeight} className="absolute inset-0 overflow-visible">
            <Territories layout={layout} names={names} width={mapWidth} height={mapHeight} />
            {geometry.map((entry) => (
              <ArrowLine
                key={entry.arrow.id}
                entry={entry}
                focus={focus}
                lit={lit}
                active={!inactiveLinkKinds.has(entry.arrow.relation)}
                onToggleActive={onToggleRelation}
                onPoint={point}
                onLeave={leave}
                onPress={press}
              />
            ))}
          </svg>

          {layout.datasets.map((dataset) => (
            <div key={dataset.sourceId} role="group" aria-label={dataset.name}>
              {dataset.kinds.map((kind) => (
                <KindButton
                  key={kind.key}
                  kind={kind}
                  tone={dataset.tone}
                  nameSide={sides.get(lensKindKey(kind)) ?? "below"}
                  focus={focus}
                  lit={lit}
                  active={!inactiveNodeKinds.has(kind.key)}
                  dragging={dragging === lensKindKey(kind)}
                  hintId={hintId}
                  handlers={handlers}
                />
              ))}
              {geometry
                .filter((entry) => entry.arrow.from.sourceId === dataset.sourceId)
                .map((entry) => (
                  <ArrowChip
                    key={entry.arrow.id}
                    entry={entry}
                    layout={layout}
                    focus={focus}
                    lit={lit}
                    active={!inactiveLinkKinds.has(entry.arrow.relation)}
                    onToggleActive={onToggleRelation}
                    onPoint={point}
                    onLeave={leave}
                    onPress={press}
                  />
                ))}
            </div>
          ))}
        </div>
      </div>

      {dock ? <LensDock layout={dock.layout} resolved={dock.resolved} rows={rows} onClosed={returnFocus} /> : null}
    </section>
  );
};
