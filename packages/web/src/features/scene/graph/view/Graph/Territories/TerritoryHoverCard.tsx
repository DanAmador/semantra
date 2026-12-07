import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useTerritoryHoverStore } from "./territoryHoverStore";

import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { portalContainer } from "@/shared/host/appScope";

/** How long the cursor rests on a Group's name before its card appears. */
export const TERRITORY_CARD_DELAY_MS = 150;

/** Gap between the cursor and the card. */
const CURSOR_OFFSET_PX = 14;
const EDGE_MARGIN_PX = 8;

/**
 * The small card near the cursor naming the Group whose name the pointer rests on (#115), as one
 * line, "utils · 65" (quiet-scene/136): a territory's empty space shows none, since Groups cover
 * most of the Scene; what else there is to know is the Inspector's, once the Group is selected.
 * Not interactive
 * (`pointer-events-none`), so it never steals a hover or a click from the
 * canvas. Portaled to `document.body` with `position: fixed`, like the
 * marquee, so it tracks the true cursor rather than the canvas origin.
 *
 * Never shown while the node or canvas menu is open, and layered at `z-40`,
 * below menus and dialogs (`z-50`), so it can never cover Explore and friends.
 */
export const TerritoryHoverCard = () => {
  const hover = useTerritoryHoverStore((state) => state.hover);
  const menuOpen = useRadialMenuStore((state) => state.isOpen);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [flip, setFlip] = useState({ x: false, y: false });

  const groupKey = menuOpen || !hover?.named ? null : hover.groupKey;
  useEffect(() => {
    if (groupKey === null) {
      setShownKey(null);
      return;
    }
    setShownKey((current) => (current === groupKey ? current : null));
    const timer = window.setTimeout(() => setShownKey(groupKey), TERRITORY_CARD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [groupKey]);

  const visible = groupKey !== null && hover !== null && shownKey === hover.groupKey;

  // Keep the card on screen: flip it to the other side of the cursor near an edge.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!visible || !card || !hover) return;
    const x = hover.clientX + CURSOR_OFFSET_PX + card.offsetWidth > window.innerWidth - EDGE_MARGIN_PX;
    const y = hover.clientY + CURSOR_OFFSET_PX + card.offsetHeight > window.innerHeight - EDGE_MARGIN_PX;
    setFlip((current) => (current.x === x && current.y === y ? current : { x, y }));
  }, [visible, hover]);

  if (!visible || typeof document === "undefined") return null;

  const width = cardRef.current?.offsetWidth ?? 0;
  const height = cardRef.current?.offsetHeight ?? 0;
  const left = flip.x ? hover.clientX - CURSOR_OFFSET_PX - width : hover.clientX + CURSOR_OFFSET_PX;
  const top = flip.y ? hover.clientY - CURSOR_OFFSET_PX - height : hover.clientY + CURSOR_OFFSET_PX;

  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      className="pointer-events-none fixed z-40 max-w-[16rem] rounded-lg border border-white/15 bg-slate-900/95 px-2.5 py-1 text-[12px] leading-snug text-slate-300 shadow-lg backdrop-blur-sm"
      style={{ left: `${Math.max(EDGE_MARGIN_PX, left)}px`, top: `${Math.max(EDGE_MARGIN_PX, top)}px` }}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/20"
          style={{ backgroundColor: hover.color }}
        />
        <span className="truncate font-medium text-slate-100">{hover.card.name}</span>{" "}
        {/* A flex row drops the space from layout; it keeps the line reading "utils · 65". */}
        <span className="shrink-0 font-mono tabular-nums text-slate-400">· {hover.card.count}</span>
      </div>
    </div>,
    portalContainer() ?? document.body,
  );
};
