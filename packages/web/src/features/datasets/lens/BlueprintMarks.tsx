import { useId, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

import { LENS_COPY } from "./lensCopy";
import { arrowChipText, kindNameIn, MEANING_STROKE, type ArrowGeometry, type NameSide, type Point } from "./lensGeometry";
import { lensKindKey, TERRITORY_PAD, type LensArrow, type LensEmphasis, type LensKind, type LensLayout } from "./lensModel";
import type { LensFocus } from "./lensStore";

import { fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { cn } from "@/shared/lib/utils";

/**
 * The Blueprint's marks (#159), drawn straight onto the Scene with no card behind them: each
 * Dataset's territory, each relation's line, each kind's circle and each arrow's chip. Words sit
 * on a halo of the canvas colour so they read over the graph. `BlueprintLens` owns what they do.
 */

/** The data attribute that ties a kind or arrow button to its focus, to give focus back to it. */
export const LENS_KEY_ATTR = "data-lens-key";

/** One string per focus, for the button that opens it. */
export const lensFocusKey = (focus: LensFocus): string => JSON.stringify([focus.type, focus.sourceId, focus.key]);

export const kindFocus = (kind: LensKind): LensFocus => ({ sourceId: kind.sourceId, type: "kind", key: kind.key });
export const arrowFocus = (arrow: LensArrow): LensFocus => ({ sourceId: arrow.from.sourceId, type: "relation", key: arrow.id });

/** Words over the live graph: a soft halo of the canvas colour behind each letter. */
export const HALO =
  "[text-shadow:0_0_2px_hsl(var(--background)),0_0_5px_hsl(var(--background)),0_0_9px_hsl(var(--background))]";

/** How a mark looks while something else on the map is pointed at. */
const DIMMED = "opacity-25";

/** The dock is on this arrow, or on a relation folded into it. */
export const isArrowFocused = (arrow: LensArrow, focus: LensFocus | null): boolean =>
  focus?.type === "relation" && (focus.key === arrow.id || (arrow.folds ?? []).some((inner) => inner.id === focus.key));

/** Whether a kind or arrow is dimmed: something is lit, and not it. */
export const dimmedKind = (kind: LensKind, lit: LensEmphasis | null): boolean => lit !== null && !lit.kinds.has(lensKindKey(kind));
export const dimmedArrow = (arrow: LensArrow, lit: LensEmphasis | null): boolean => lit !== null && !lit.arrows.has(arrow.id);

/** The one relation a click on an arrow hides or shows: none on a fold, or on links with no name. */
const toggledRelation = (arrow: LensArrow): string | null => (arrow.folded === undefined && arrow.relation ? arrow.relation : null);

/** A click hides or shows an arrow's relation; an arrow with no one relation opens the dock instead. */
const clickArrow = (arrow: LensArrow, onToggleActive: ((relation: string) => void) | undefined, onPress: (focus: LensFocus) => void) => {
  const relation = toggledRelation(arrow);
  if (relation !== null && onToggleActive) onToggleActive(relation);
  else onPress(arrowFocus(arrow));
};

/** The context menu (a right-click, a long press, the menu key) opens the dock instead of the browser's menu. */
const openDock = (event: MouseEvent, onPress: (focus: LensFocus) => void, focus: LensFocus) => {
  event.preventDefault();
  event.stopPropagation();
  onPress(focus);
};

/**
 * One territory per Dataset: the union of a padded circle around each of its kinds, filled with
 * the Dataset's tone at low opacity (the group's opacity, so overlaps don't darken) and edged with
 * a line along the union's outline (each circle's outline, masked where another circle covers it).
 */
export const Territories = ({
  layout,
  names,
  width,
  height,
}: {
  layout: LensLayout;
  names: ReadonlyMap<string, Point>;
  width: number;
  height: number;
}) => {
  const id = useId().replace(/:/g, "");
  const pad = TERRITORY_PAD * layout.scale;
  return (
    <>
      {layout.datasets.map((dataset, index) => {
        const maskId = `${id}-territory-${index}`;
        const name = names.get(dataset.sourceId) ?? { x: dataset.kinds[0]?.x ?? 0, y: 14 };
        return (
          <g key={dataset.sourceId} data-territory={dataset.sourceId}>
            <mask id={maskId} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
              <rect x={0} y={0} width={width} height={height} fill="white" />
              {dataset.kinds.map((kind) => (
                <circle key={kind.key} cx={kind.x} cy={kind.y} r={kind.r + pad - 1} fill="black" />
              ))}
            </mask>
            <g opacity={0.12}>
              {dataset.kinds.map((kind) => (
                <circle key={kind.key} cx={kind.x} cy={kind.y} r={kind.r + pad} fill={dataset.tone} />
              ))}
            </g>
            <g mask={`url(#${maskId})`} opacity={0.5}>
              {dataset.kinds.map((kind) => (
                <circle
                  key={kind.key}
                  cx={kind.x}
                  cy={kind.y}
                  r={kind.r + pad}
                  fill="none"
                  stroke={dataset.tone}
                  strokeWidth={1.6}
                />
              ))}
            </g>
            <text
              x={name.x}
              y={name.y}
              textAnchor="middle"
              fill={dataset.tone}
              stroke="hsl(var(--background))"
              strokeWidth={4}
              strokeLinejoin="round"
              paintOrder="stroke"
              className="font-sans text-xs font-semibold uppercase tracking-[0.16em]"
            >
              {dataset.name}
            </text>
          </g>
        );
      })}
    </>
  );
};

/**
 * A relation's line, styled by its meaning: in the signal colour while the dock is on it, faded
 * while something else is pointed at. A wider, unseen stroke along it is what the pointer finds:
 * a click hides or shows the relation, the context menu opens the dock on it.
 */
export const ArrowLine = ({
  entry,
  focus,
  lit,
  onToggleActive,
  onPoint,
  onLeave,
  onPress,
  active = true,
}: {
  entry: ArrowGeometry;
  focus: LensFocus | null;
  lit: LensEmphasis | null;
  active?: boolean;
  onToggleActive?: (relation: string) => void;
  onPoint: (focus: LensFocus) => void;
  onLeave: (focus: LensFocus) => void;
  onPress: (focus: LensFocus) => void;
}) => {
  const { arrow } = entry;
  const own = arrowFocus(arrow);
  const focused = isArrowFocused(arrow, focus);
  const dimmed = dimmedArrow(arrow, lit);
  const shown = focused || (lit !== null && !dimmed);
  const opacity = dimmed ? 0.12 : shown ? 1 : active ? 0.7 : 0.25;
  const stroke = MEANING_STROKE[arrow.meaning];
  return (
    <g className={cn("transition-opacity", focused ? "text-ring" : "text-foreground")}>
      <path
        data-arrow=""
        data-relation={arrow.relation}
        data-meaning={arrow.meaning}
        data-focused={focused ? "true" : undefined}
        data-dimmed={dimmed ? "true" : undefined}
        data-inactive={!active ? "true" : undefined}
        d={entry.path}
        fill="none"
        stroke="currentColor"
        strokeOpacity={opacity}
        strokeWidth={stroke.width + (shown ? 0.8 : 0)}
        strokeDasharray={!active ? "4 4" : stroke.dash}
        strokeLinecap={stroke.cap}
      />
      {entry.head ? (
        <polygon
          points={entry.head.map((point) => `${point.x},${point.y}`).join(" ")}
          fill={stroke.head === "filled" ? "currentColor" : "none"}
          fillOpacity={opacity}
          stroke="currentColor"
          strokeOpacity={opacity}
          strokeWidth={stroke.head === "filled" ? 1 : 1.3}
          strokeLinejoin="round"
        />
      ) : null}
      <path
        data-arrow-hit=""
        d={entry.path}
        fill="none"
        stroke="transparent"
        strokeWidth={14}
        pointerEvents="stroke"
        className="cursor-pointer"
        onPointerDown={(event) => event.stopPropagation()}
        onPointerEnter={() => onPoint(own)}
        onPointerLeave={() => onLeave(own)}
        onClick={() => clickArrow(arrow, onToggleActive, onPress)}
        onContextMenu={(event) => openDock(event, onPress, own)}
      />
    </g>
  );
};

/**
 * What a kind's circle does: a click hides or shows the kind, the context menu opens the dock on
 * it; it is pointed at, dragged and moved with the arrow keys.
 */
export interface KindHandlers {
  onPoint: (focus: LensFocus) => void;
  onLeave: (focus: LensFocus) => void;
  /** Opens the dock on it, or closes the dock already on it. */
  onPress: (focus: LensFocus) => void;
  onToggleActive: (kind: LensKind) => void;
  onPointerDown: (kind: LensKind, event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (kind: LensKind, event: KeyboardEvent<HTMLButtonElement>) => void;
}

export const KindButton = ({
  kind,
  tone,
  nameSide,
  focus,
  lit,
  active = true,
  dragging,
  hintId,
  handlers,
}: {
  kind: LensKind;
  tone: string;
  /** Its name under its circle, or over it when an arrow comes in from below. */
  nameSide: NameSide;
  focus: LensFocus | null;
  lit: LensEmphasis | null;
  active?: boolean;
  dragging: boolean;
  hintId: string;
  handlers: KindHandlers;
}) => {
  const own = kindFocus(kind);
  const focused = focus?.type === "kind" && focus.sourceId === kind.sourceId && focus.key === kind.key;
  const dimmed = dimmedKind(kind, lit);
  return (
    <button
      type="button"
      {...{ [LENS_KEY_ATTR]: lensFocusKey(own) }}
      data-dimmed={dimmed ? "true" : undefined}
      data-dragging={dragging ? "true" : undefined}
      data-inactive={!active ? "true" : undefined}
      aria-label={fillPlural(LENS_COPY.kindButton, kind.count, { name: kind.name })}
      aria-describedby={hintId}
      aria-pressed={focused}
      onClick={() => handlers.onToggleActive(kind)}
      onContextMenu={(event) => openDock(event, handlers.onPress, own)}
      onPointerEnter={() => handlers.onPoint(own)}
      onPointerLeave={() => handlers.onLeave(own)}
      onFocus={() => handlers.onPoint(own)}
      onBlur={() => handlers.onLeave(own)}
      onPointerDown={(event) => {
        event.stopPropagation();
        handlers.onPointerDown(kind, event);
      }}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerCancel={handlers.onPointerUp}
      onKeyDown={(event) => handlers.onKeyDown(kind, event)}
      style={{
        left: kind.x - kind.r,
        top: kind.y - kind.r,
        width: kind.r * 2,
        height: kind.r * 2,
        borderColor: focused ? undefined : tone,
      }}
      className={cn(
        "pointer-events-auto absolute flex touch-none items-center justify-center rounded-full bg-card font-mono text-xs text-muted-foreground shadow-sm transition-[opacity,box-shadow] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        dragging ? "cursor-grabbing shadow-lg ring-2 ring-ring/60" : "cursor-grab",
        focused ? "border-[2.5px] border-ring" : "border-[1.5px]",
        !active && "border-dashed opacity-45",
        dimmed && DIMMED,
      )}
    >
      <span className={cn(!active && "line-through opacity-60")}>
        {kind.count.toLocaleString("en-US")}
      </span>
      <span
        data-name-side={nameSide}
        className={cn(
          "pointer-events-none absolute left-1/2 max-w-[12rem] -translate-x-1/2 truncate whitespace-nowrap font-serif text-lg leading-5 max-sm:text-base",
          nameSide === "below" ? "top-full mt-1" : "bottom-full mb-1",
          HALO,
          focused ? "text-signal" : "text-foreground",
          !active && "line-through decoration-muted-foreground/60 opacity-60",
        )}
      >
        {kind.name}
      </span>
    </button>
  );
};

const relationName = (relation: string): string => (relation === "" ? LENS_COPY.noRelation : relation);

/**
 * An arrow's chip: "interference 66", or "3 within Part" on a folded loop. Every chip is tucked
 * away until its arrow or one of its kinds is pointed at, the dock is on it, or it is reached with
 * the keyboard, so the map opens on its kinds and lines alone. A click hides or shows its
 * relation, the context menu opens the dock on it.
 */
export const ArrowChip = ({
  entry,
  layout,
  focus,
  lit,
  active = true,
  onToggleActive,
  onPoint,
  onLeave,
  onPress,
}: {
  entry: ArrowGeometry;
  layout: LensLayout;
  focus: LensFocus | null;
  lit: LensEmphasis | null;
  active?: boolean;
  onToggleActive?: (relation: string) => void;
  onPoint: (focus: LensFocus) => void;
  onLeave: (focus: LensFocus) => void;
  onPress: (focus: LensFocus) => void;
}) => {
  const { arrow } = entry;
  const own = arrowFocus(arrow);
  const focused = isArrowFocused(arrow, focus);
  const dimmed = dimmedArrow(arrow, lit);
  const tucked = !focused && (lit === null || dimmed);
  const from = kindNameIn(layout, arrow.from);
  const label =
    arrow.folded !== undefined
      ? fillPlural(LENS_COPY.foldButton, arrow.count, { relations: arrow.folded, kind: from })
      : fillPlural(LENS_COPY.arrowButton, arrow.count, {
          relation: relationName(arrow.relation),
          from,
          to: kindNameIn(layout, arrow.to),
        });
  return (
    <button
      type="button"
      {...{ [LENS_KEY_ATTR]: lensFocusKey(own) }}
      data-dimmed={dimmed ? "true" : undefined}
      data-tucked={tucked ? "true" : undefined}
      data-inactive={!active ? "true" : undefined}
      aria-label={label}
      aria-pressed={focused}
      onClick={() => clickArrow(arrow, onToggleActive, onPress)}
      onContextMenu={(event) => openDock(event, onPress, own)}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerEnter={() => onPoint(own)}
      onPointerLeave={() => onLeave(own)}
      onFocus={() => onPoint(own)}
      onBlur={() => onLeave(own)}
      style={{ left: entry.label.x, top: entry.label.y }}
      className={cn(
        "absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border bg-card/95 px-2 py-0.5 font-mono text-xs leading-4 shadow-sm transition-[opacity,colors] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:py-1.5",
        focused ? "border-ring text-signal" : "border-border text-foreground hover:border-foreground/40",
        !active && "border-dashed opacity-45 line-through",
        tucked ? "pointer-events-none opacity-0" : "pointer-events-auto",
        !tucked && dimmed && DIMMED,
      )}
    >
      {arrowChipText(arrow, layout)}
    </button>
  );
};
