import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { MappingView, MapView } from "./mappingView";

import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { arrowGeometry, MEANING_STROKE, type ArrowGeometry, type Point } from "@/features/datasets/lens/lensGeometry";
import {
  lensArrowId,
  lensFoldId,
  type LensArrow,
  type LensKind,
  type LensLayout,
} from "@/features/datasets/lens/lensModel";
import { cn } from "@/shared/lib/utils";

/**
 * The Mapping panel's relation map (#144, variant D of #143): the Dataset's kinds as circles
 * sized by count, its relations as arrows styled by meaning (the lens's own geometry, so the map
 * and the Blueprint lens draw alike). More than two relations inside one kind fold into one loop.
 * Clicking a kind or an arrow selects it; the sentences below select with it.
 */

/** What the panel has selected: a kind or a relation, by the key the files name it with. */
export type MappingFocus = { type: "kind"; key: string } | { type: "relation"; key: string };

export const MAP_WORDS = {
  label: "Relation map",
  kindButton: { one: "{name}, {count}", other: "{name}, {count}" },
  arrowChip: "{relation} · {count}",
  arrowButton: { one: "{relation}, {count} link", other: "{relation}, {count} links" },
  foldChip: "{relations} within {kind}",
  foldButton: { one: "{relations} relations within {kind}, {count} link", other: "{relations} relations within {kind}, {count} links" },
} as const;

/** The map's one Dataset, as the lens geometry names it. */
const SOURCE = "map";
/** The map's height, in px, unless it is given more; it is as wide as the room it is given. */
export const MAP_HEIGHT = 190;
const FALLBACK_WIDTH = 320;
const MIN_RADIUS = 10;
const RADIUS_SPAN = 18;
/** A kind without a count (a Blueprint summary's) is drawn at this one size. */
const PLAIN_RADIUS = 16;
/** Room kept around the kinds for their names and loops, in px. */
const PAD_X = 64;
const PAD_Y = 48;
/** More relations than this from a kind to itself fold into one loop. */
const MAX_SELF_LOOPS = 2;
/** The map is smaller than the lens: loops and fanned arrows shrink with it. */
const SCALE = 0.7;
/** A chip's rough size: its 10 px mono letters, its padding and border, and some air at the map's edge. */
const CHIP_CHAR = 6.1;
const CHIP_PAD = 14;
const CHIP_HALF_HEIGHT = 9;
const CHIP_EDGE = 2;

const ref = (key: string) => ({ sourceId: SOURCE, key });

/**
 * The view as a one-Dataset lens layout: kinds round an ellipse, one arrow per relation and pair.
 * The Mapping panel's map and the Blueprint preview (#193) both draw from it. `height`: a taller
 * map than the panel's, for the Connector library's pane (#195).
 */
export const mapLayout = (view: MapView, width: number, height: number = MAP_HEIGHT): LensLayout => {
  const maxCount = Math.max(1, ...view.kinds.map((kind) => kind.count ?? 0));
  const cx = width / 2;
  const cy = height / 2;
  const rx = Math.max(0, width / 2 - PAD_X);
  const ry = Math.max(0, height / 2 - PAD_Y);
  const n = view.kinds.length;
  const kinds: LensKind[] = view.kinds.map((kind, index) => {
    // One kind sits in the middle; two sit side by side; more go round, the first on the left.
    const angle = Math.PI + (2 * Math.PI * index) / Math.max(1, n);
    return {
      ...ref(kind.key),
      name: kind.name,
      count: kind.count ?? 0,
      x: n === 1 ? cx : cx + Math.cos(angle) * rx,
      y: n === 1 ? cy : cy + Math.sin(angle) * ry,
      r: kind.count === undefined ? PLAIN_RADIUS : MIN_RADIUS + RADIUS_SPAN * Math.sqrt(kind.count / maxCount),
    };
  });

  const arrows = new Map<string, LensArrow>();
  for (const relation of view.relations) {
    const undirected = relation.meaning === "similarity" || relation.meaning === "unknown";
    for (const pair of relation.pairs) {
      // A relation without a direction is one arrow between two kinds, whichever way it was stored.
      const [from, to] = undirected && pair.to < pair.from ? [pair.to, pair.from] : [pair.from, pair.to];
      const id = lensArrowId(relation.key, ref(from), ref(to));
      const arrow = arrows.get(id);
      const count = pair.count ?? 0;
      if (arrow) arrow.count += count;
      else arrows.set(id, { id, relation: relation.key, from: ref(from), to: ref(to), count, meaning: relation.meaning });
    }
  }
  const loops = new Map<string, LensArrow[]>();
  for (const arrow of arrows.values()) {
    if (arrow.from.key === arrow.to.key) loops.set(arrow.from.key, [...(loops.get(arrow.from.key) ?? []), arrow]);
  }
  const out: LensArrow[] = [];
  for (const arrow of arrows.values()) {
    const own = arrow.from.key === arrow.to.key ? loops.get(arrow.from.key) : undefined;
    if (!own || own.length <= MAX_SELF_LOOPS) out.push(arrow);
  }
  for (const [key, own] of loops) {
    if (own.length <= MAX_SELF_LOOPS) continue;
    const meanings = new Set(own.map((arrow) => arrow.meaning));
    out.push({
      id: lensFoldId(ref(key)),
      relation: "",
      from: ref(key),
      to: ref(key),
      count: own.reduce((sum, arrow) => sum + arrow.count, 0),
      meaning: meanings.size === 1 ? own[0]!.meaning : "unknown",
      folded: own.length,
      folds: own,
    });
  }
  return {
    datasets: [{ sourceId: SOURCE, name: view.title, tone: "", kinds }],
    arrows: out,
    scale: SCALE,
    frame: { x: 0, y: 0, width, height },
  };
};

/** The widest a chip gets, in px: the map's width less the air at its edges. Longer words end in an ellipsis. */
export const chipMaxWidth = (width: number): number => Math.max(0, width - 2 * CHIP_EDGE);

/**
 * Where an arrow's chip goes: its arrow's spot, moved in from the map's edge when its words would
 * run off it (a loop on the kind at the left reaches out past the edge). A chip wider than the
 * map is cut to it (`chipMaxWidth`) and sits in its middle.
 */
export const chipSpot = (label: Point, text: string, width: number, height: number = MAP_HEIGHT): Point => {
  const half = Math.min((text.length * CHIP_CHAR + CHIP_PAD) / 2 + CHIP_EDGE, width / 2);
  const halfHeight = CHIP_HALF_HEIGHT + CHIP_EDGE;
  return {
    x: Math.min(Math.max(label.x, half), width - half),
    y: Math.min(Math.max(label.y, halfHeight), height - halfHeight),
  };
};

/** The relations an arrow stands for: its own, or every one folded into it. */
const relationsOf = (arrow: LensArrow): string[] => (arrow.folds ?? [arrow]).map((inner) => inner.relation);

const touches = (arrow: LensArrow, kind: string): boolean => arrow.from.key === kind || arrow.to.key === kind;

type ArrowState = "selected" | "quiet" | "plain";

const arrowState = (arrow: LensArrow, focus: MappingFocus | null): ArrowState => {
  if (!focus) return "plain";
  if (focus.type === "relation") return relationsOf(arrow).includes(focus.key) ? "selected" : "plain";
  return touches(arrow, focus.key) ? "plain" : "quiet";
};

/** A relation's line, styled by its meaning (`MEANING_STROKE`), with its arrowhead when it has a direction. */
export const ArrowLine = ({ entry, state }: { entry: ArrowGeometry; state: ArrowState }) => {
  const stroke = MEANING_STROKE[entry.arrow.meaning];
  const opacity = state === "quiet" ? 0.2 : state === "selected" ? 1 : 0.7;
  return (
    <g className={state === "selected" ? "text-ring" : "text-foreground"}>
      <path
        data-arrow=""
        data-relation={entry.arrow.relation}
        data-meaning={entry.arrow.meaning}
        data-state={state}
        d={entry.path}
        fill="none"
        stroke="currentColor"
        strokeOpacity={opacity}
        strokeWidth={stroke.width + (state === "selected" ? 0.8 : 0)}
        strokeDasharray={stroke.dash}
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
    </g>
  );
};

export interface RelationMapProps {
  view: MappingView;
  focus: MappingFocus | null;
  onSelect: (focus: MappingFocus) => void;
}

/** The map's box and its width in px, measured and kept as the box is resized. */
export const useMapWidth = () => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setWidth(box.clientWidth || FALLBACK_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return [boxRef, width] as const;
};

export const RelationMap = ({ view, focus, onSelect }: RelationMapProps) => {
  const [boxRef, width] = useMapWidth();
  const layout = useMemo(() => mapLayout(view, width), [view, width]);
  const geometry = useMemo(() => arrowGeometry(layout), [layout]);
  const kinds = layout.datasets[0]?.kinds ?? [];
  const nameOf = (key: string) => view.kinds.find((kind) => kind.key === key)?.name ?? key;
  const relationName = (key: string) => view.relations.find((relation) => relation.key === key)?.name ?? key;

  return (
    <div
      ref={boxRef}
      role="group"
      aria-label={MAP_WORDS.label}
      className="relative w-full overflow-hidden rounded-lg border border-border bg-background/60"
      style={{ height: MAP_HEIGHT }}
    >
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${MAP_HEIGHT}`}>
        {geometry.map((entry) => (
          <ArrowLine key={entry.arrow.id} entry={entry} state={arrowState(entry.arrow, focus)} />
        ))}
      </svg>
      {kinds.map((kind) => {
        const selected = focus?.type === "kind" && focus.key === kind.key;
        const quiet = focus?.type === "kind" && !selected;
        return (
          <button
            key={kind.key}
            type="button"
            data-kind={kind.key}
            aria-label={fillPlural(MAP_WORDS.kindButton, kind.count, { name: kind.name })}
            aria-pressed={selected}
            onClick={() => onSelect({ type: "kind", key: kind.key })}
            style={{ left: kind.x - kind.r, top: kind.y - kind.r, width: kind.r * 2, height: kind.r * 2 }}
            className={cn(
              "absolute flex items-center justify-center rounded-full bg-card font-mono text-2xs text-muted-foreground shadow-sm transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "border-2 border-ring" : "border-[1.5px] border-foreground/50",
              quiet && "opacity-60",
            )}
          >
            {kind.count.toLocaleString("en-US")}
            <span
              className={cn(
                "absolute left-1/2 top-full mt-0.5 max-w-[9rem] -translate-x-1/2 truncate whitespace-nowrap font-serif text-sm leading-4",
                selected ? "text-signal" : "text-foreground",
              )}
            >
              {kind.name}
            </span>
          </button>
        );
      })}
      {geometry.map((entry) => {
        const { arrow } = entry;
        const state = arrowState(arrow, focus);
        const folded = arrow.folded !== undefined;
        const kind = nameOf(arrow.from.key);
        const chip = folded
          ? fillMessage(MAP_WORDS.foldChip, { relations: arrow.folded ?? 0, kind })
          : fillMessage(MAP_WORDS.arrowChip, { relation: relationName(arrow.relation), count: arrow.count.toLocaleString("en-US") });
        const label = folded
          ? fillPlural(MAP_WORDS.foldButton, arrow.count, { relations: arrow.folded ?? 0, kind })
          : fillPlural(MAP_WORDS.arrowButton, arrow.count, { relation: relationName(arrow.relation) });
        const spot = chipSpot(entry.label, chip, width);
        return (
          <button
            key={arrow.id}
            type="button"
            data-arrow-chip={folded ? "fold" : arrow.relation}
            aria-label={label}
            aria-pressed={state === "selected"}
            // A fold stands for its kind's own relations: it selects the kind.
            onClick={() => onSelect(folded ? { type: "kind", key: arrow.from.key } : { type: "relation", key: arrow.relation })}
            style={{ left: spot.x, top: spot.y, maxWidth: chipMaxWidth(width) }}
            className={cn(
              "absolute -translate-x-1/2 -translate-y-1/2 truncate rounded-full border bg-card/95 px-1.5 font-mono text-2xs leading-4 shadow-sm transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              state === "selected" ? "border-ring text-signal" : "border-border text-foreground",
              state === "quiet" && "opacity-40",
            )}
          >
            {chip}
          </button>
        );
      })}
    </div>
  );
};
