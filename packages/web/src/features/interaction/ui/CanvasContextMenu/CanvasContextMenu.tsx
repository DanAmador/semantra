import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import { CanvasMenu } from "./CanvasMenu";
import { EdgeMenu } from "./EdgeMenu";
import { GroupMenu } from "./GroupMenu";
import { NodeMenu } from "./NodeMenu";

import { useSelectionIntegrity } from "@/features/interaction/hooks/useSelectionIntegrity";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { SemanticSinkMenu } from "@/features/interaction/ui/RadialMenu/SemanticSinkMenu";
import { GravitySinkInspector } from "@/features/interaction/ui/RadialMenu/SinkInspectors";
import type { TerritoryHoverGroup } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";
import { useKeyboardShortcut } from "@/shared/hooks/useKeyboardShortcut";
import { useOutsideClick } from "@/shared/hooks/useOutsideClick";
import { appScopeRoots, portalContainer } from "@/shared/host/appScope";


const MENU_W_ESTIMATE: Record<string, number> = {
  node: 180,
  canvas: 180,
  gravitySink: 336,
  semanticSink: 280,
};

const MENU_H_ESTIMATE: Record<string, number> = {
  node: 140,
  canvas: 288,
  gravitySink: 440,
  semanticSink: 230,
};

const VIEWPORT_MARGIN = 8;
const SINK_EDITOR_CLEARANCE = 28;

interface Size {
  width: number;
  height: number;
}

/**
 * Flips the menu to the opposite side of the click point when it would
 * overflow that edge (right -> left of the cursor, bottom -> above it), then
 * clamps as a last resort so it's never placed off-screen even for a menu
 * taller/wider than the viewport itself.
 *
 * Pure and exported for direct testing: jsdom's `getBoundingClientRect`
 * always reports 0x0, so the real behavior lives in this function, verified
 * against `{width, height}` values a real browser would measure, not in a
 * DOM-rendering test.
 */
export const clampMenuPosition = (
  point: { x: number; y: number },
  size: Size,
  viewport: Size,
  margin = VIEWPORT_MARGIN
): { left: number; top: number } => {
  let left = point.x;
  let top = point.y;

  if (left + size.width + margin > viewport.width) left = point.x - size.width;
  if (top + size.height + margin > viewport.height) top = point.y - size.height;

  const maxLeft = Math.max(margin, viewport.width - size.width - margin);
  const maxTop = Math.max(margin, viewport.height - size.height - margin);
  left = Math.min(Math.max(margin, left), maxLeft);
  top = Math.min(Math.max(margin, top), maxTop);

  return { left, top };
};

export interface Bounds {
  left?: number;
  top?: number;
  width: number;
  height: number;
}

/**
 * Places a floating editor beside the rendered anchor bounds: right, then
 * left, then below, then above (the vertical fallbacks keep the anchor visible
 * in narrow panes such as a 300 px sidebar where left/right cannot fit).
 */
export const placeBesidePoint = (
  point: { x: number; y: number },
  size: Size,
  bounds: Bounds,
  margin = VIEWPORT_MARGIN,
  clearance = SINK_EDITOR_CLEARANCE,
  anchor = { left: point.x, right: point.x, top: point.y, bottom: point.y },
): { left: number; top: number } => {
  const originLeft = bounds.left ?? 0;
  const originTop = bounds.top ?? 0;
  const minLeft = originLeft + margin;
  const minTop = originTop + margin;
  const maxLeft = Math.max(minLeft, originLeft + bounds.width - size.width - margin);
  const maxTop = Math.max(minTop, originTop + bounds.height - size.height - margin);
  const clampLeft = (value: number) => Math.min(Math.max(minLeft, value), maxLeft);
  const clampTop = (value: number) => Math.min(Math.max(minTop, value), maxTop);

  // Right of anchor
  const rightLeft = anchor.right + clearance;
  if (rightLeft + size.width + margin <= originLeft + bounds.width) {
    return { left: rightLeft, top: clampTop(point.y - size.height / 2) };
  }

  // Left of anchor
  const leftLeft = anchor.left - clearance - size.width;
  if (leftLeft >= minLeft) {
    return { left: leftLeft, top: clampTop(point.y - size.height / 2) };
  }

  // Below anchor (preferred in narrow panes)
  const belowTop = anchor.bottom + clearance;
  if (belowTop + size.height + margin <= originTop + bounds.height) {
    return { left: clampLeft(point.x - size.width / 2), top: belowTop };
  }

  // Above anchor
  const aboveTop = anchor.top - clearance - size.height;
  if (aboveTop >= minTop) {
    return { left: clampLeft(point.x - size.width / 2), top: aboveTop };
  }

  // Last resort: pick the vertical side with more room and clamp into view.
  const spaceBelow = originTop + bounds.height - anchor.bottom;
  const spaceAbove = anchor.top - originTop;
  return {
    left: clampLeft(point.x - size.width / 2),
    top: clampTop(spaceBelow >= spaceAbove ? belowTop : aboveTop),
  };
};

const menuBounds = (): Bounds => {
  const root = appScopeRoots()[0];
  if (root) {
    const rect = root.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
  }
  return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
};

/**
 * The node/canvas/sink right-click menu (lane K item 4). Three fixes over a
 * live-found bug (a tour beat's "Expand neighbours" could be hidden low on
 * screen):
 *
 * 1. Portaled to `document.body` (`createPortal`): the menu used to render
 *    wherever `<CanvasContextMenu />` sits in the tree (inside `Viewport.tsx`,
 *    itself under the scene's `z-0` canvas wrapper) — a `position:fixed`
 *    descendant of a stacking-context-establishing ancestor is STILL confined
 *    under siblings of that ancestor with a higher z-index (the filmstrip's
 *    `z-20`), regardless of its own `z-50`. Portaling escapes every ancestor
 *    stacking context, the only fix that actually works for a `fixed` element
 *    trapped this way.
 * 2. Flip-or-clamp against the REAL rendered size (`clampMenuPosition`, a
 *    `useLayoutEffect` measuring `menuRef`), not just the static per-mode
 *    estimate the position math used before: the estimates are a rough
 *    guess, and the actual height varies with how many rows a given
 *    menu renders (connector actions, "Find path to X", etc.) — a fixed
 *    estimate is exactly how "the last item runs past the bottom" happens
 *    regardless of the clamp math around it. The estimate is kept ONLY as
 *    the fallback position for the single commit before the layout effect
 *    corrects it, so there's never a visible jump.
 * 3. Arrow-key roving focus + Esc (Esc already existed). Generic over
 *    whatever the active submenu (`NodeMenu`/`CanvasMenu`/the sink
 *    inspectors) rendered — it walks the portal's own enabled `<button>`
 *    descendants, so none of those files need their own key handling.
 * 4. Focus restore on close (fix round 2): the menu focuses its first item
 *    on open, but never returned focus anywhere on close, so it always
 *    landed on `<body>` afterward — silently breaking any focus-gated
 *    shortcut (e.g. #69's arrow-walk, gated on the scene canvas having
 *    focus) for the rest of the session. Whatever had focus right before the
 *    menu opened is remembered and restored on every close path (item
 *    chosen, Esc, outside click — all of them unmount this portal) — but
 *    (fix round 3) only when focus is still unclaimed at that point (inside
 *    the menu, on `<body>`, or nowhere): some items deliberately hand focus
 *    off elsewhere as part of what they do ("Find path to..."/"Find path
 *    from here..." focus the palette/path composer's input), and restoring
 *    over that would leave the visitor unable to type into what the item
 *    just opened.
 */
export const CanvasContextMenu = () => {
  const { isOpen, screenPosition, worldPosition, mode, targetId, targetData, closeMenu } =
    useRadialMenuStore();
  // The Group menu's Group, as the provider handed it over (`useRegisterContextMenuProviders`).
  const group = mode === "group" ? (targetData as { group?: TerritoryHoverGroup } | null)?.group : undefined;

  const anchorBounds = mode === "semanticSink"
    ? (targetData as { anchorBounds?: Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom"> } | null)?.anchorBounds ?? undefined
    : undefined;
  const menuRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ left: number; top: number } | null>(null);

  // K1 (unrelated to this menu's own open/closed state): this component is
  // already rendered unconditionally for the lifetime of the scene canvas
  // (mounted once by `Viewport.tsx`), so it doubles as the always-on host
  // for `useSelectionIntegrity`, the same bystander-hook pattern
  // `useHoveredNodeIntegrity` uses from `Graph.tsx`. It keeps
  // `selectionStore` pruned of nodes that left the scene (Hide, an undo, a
  // dataset detach), independent of whether a menu is actually open.
  useSelectionIntegrity();

  useOutsideClick(menuRef, () => closeMenu(), {
    enabled: isOpen,
    events: ["pointerdown"],
    useCapture: true,
  });

  // An open menu owns Escape: taken on `window` on the way in, so neither the Scene's own Escape nor
  // the one a host hears after the page's (Obsidian's "back to the last note", which skips a key
  // already marked handled) sees it, wherever the focus is (316).
  useKeyboardShortcut(
    "Escape",
    (event) => {
      if (!isOpen || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    },
    { useCapture: true },
  );

  // Estimate-based fallback position: only ever visible for the single
  // pre-layout-effect commit, never painted (see the class doc above).
  const estimated = useMemo(() => {
    if (!isOpen || !mode) return { left: 0, top: 0 };
    const bounds = menuBounds();
    const size = {
      width: Math.min(MENU_W_ESTIMATE[mode] ?? 200, Math.max(160, bounds.width - VIEWPORT_MARGIN * 2)),
      height: MENU_H_ESTIMATE[mode] ?? 250,
    };
    return mode === "semanticSink"
      ? placeBesidePoint(screenPosition, size, bounds, VIEWPORT_MARGIN, anchorBounds ? VIEWPORT_MARGIN : SINK_EDITOR_CLEARANCE, anchorBounds)
      : clampMenuPosition(screenPosition, size, { width: window.innerWidth, height: window.innerHeight });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately depends on the x/y VALUES, not the screenPosition object's identity, so a same-valued new object from the store never forces a needless recompute.
  }, [isOpen, mode, screenPosition.x, screenPosition.y, anchorBounds]);

  // Corrects against the menu's ACTUAL rendered size once it's in the DOM.
  // Runs before paint (useLayoutEffect), so the visitor never sees the
  // estimate-positioned frame.
  useLayoutEffect(() => {
    setMeasured(null);
    if (!isOpen || !mode) return;
    const element = menuRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const bounds = menuBounds();
    const size = { width: rect.width, height: rect.height };
    setMeasured(
      mode === "semanticSink"
        ? placeBesidePoint(screenPosition, size, bounds, VIEWPORT_MARGIN, anchorBounds ? VIEWPORT_MARGIN : SINK_EDITOR_CLEARANCE, anchorBounds)
        : clampMenuPosition(screenPosition, size, { width: window.innerWidth, height: window.innerHeight })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- targetId also distinguishes "the same mode reopened at a new node", which needs a fresh measurement even if screenPosition briefly matched.
  }, [isOpen, mode, screenPosition.x, screenPosition.y, targetId, anchorBounds]);

  // Focuses the first item on open so arrow keys work immediately, matching
  // a native context menu's own behavior; remembers whatever had focus right
  // before that (often the scene canvas, per `EventHandlers`' focus-on-
  // pointerdown) and restores it on close — item chosen, Esc, or an outside
  // click, every path unmounts this portal and runs the cleanup below. Fix
  // round 2: without this, focus fell to `<body>` after any right-click,
  // which silently broke #69's arrow-walk shortcut (gated on canvas focus)
  // for the rest of the session.
  //
  // Fix round 3: only restore when focus is STILL inside the menu (or gone
  // nowhere in particular) at close time — some items deliberately move focus
  // elsewhere as part of what they do ("Find path to..."/"Find path from
  // here..." open the palette or path composer and focus its input); pulling
  // focus back to the canvas in that case would leave the visitor unable to
  // type into the thing the item just opened. The menu element is captured
  // up front (not re-read from the ref inside the cleanup, which may already
  // be nulled out by the time it runs).
  useLayoutEffect(() => {
    if (!isOpen || !mode) return;
    const menuElement = menuRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const first = menuElement?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    first?.focus();

    return () => {
      const active = document.activeElement;
      const focusIsUnclaimed =
        active === null || active === document.body || (menuElement != null && menuElement.contains(active));
      if (!focusIsUnclaimed) return;
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, mode, targetId]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const container = menuRef.current;
    if (!container) return;
    const items = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")
    );
    if (items.length === 0) return;
    event.preventDefault();

    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      currentIndex === -1
        ? delta === 1
          ? 0
          : items.length - 1
        : (currentIndex + delta + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  if (!isOpen || !mode) return null;

  const { left, top } = measured ?? estimated;
  const maxWidth =
    mode === "semanticSink"
      ? Math.max(200, menuBounds().width - VIEWPORT_MARGIN * 2)
      : undefined;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      onKeyDown={handleKeyDown}
      style={{ left, top, maxWidth }}
      className={
        mode === "semanticSink"
          ? "fixed z-50 overflow-visible animate-in fade-in-0 zoom-in-95"
          : "fixed z-50 min-w-[8rem] overflow-visible rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95"
      }
    >
      {mode === "node" && (
        <NodeMenu targetId={targetId} onClose={closeMenu} />
      )}
      {mode === "edge" && targetId && <EdgeMenu edgeId={targetId} onClose={closeMenu} />}
      {mode === "group" && group && (
        <GroupMenu
          group={group}
          worldPosition={worldPosition}
          screenPosition={screenPosition}
          onClose={closeMenu}
        />
      )}
      {mode === "canvas" && (
        <CanvasMenu
          worldPosition={worldPosition}
          screenPosition={screenPosition}
          onClose={closeMenu}
        />
      )}
      {mode === "gravitySink" && (
        <GravitySinkInspector
          show={true}
          targetId={targetId}
          onClose={closeMenu}
        />
      )}
      {mode === "semanticSink" && (
        <SemanticSinkMenu
          show={true}
          targetId={targetId}
          onClose={closeMenu}
        />
      )}
    </div>,
    portalContainer() ?? document.body
  );
};
