import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import {
  arrowGeometry,
  boxesOverlap,
  kindNameSides,
  mapLabelBoxes,
  type ArrowGeometry,
  type LabelBox,
  type NameSide,
  type Point,
} from "@/features/datasets/lens/lensGeometry";
import { lensKindKey, type LensArrow, type LensKind, type LensLayout } from "@/features/datasets/lens/lensModel";
import { MEANING_WORDS, type MapView } from "@/features/datasets/mapping/mappingView";
import {
  ArrowLine,
  chipMaxWidth,
  MAP_WORDS,
  mapLayout,
  useMapWidth,
} from "@/features/datasets/mapping/RelationMap";
import type { DatasetPageTarget } from "@/features/workspace-pages/datasetPage";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { cn } from "@/shared/lib/utils";

/**
 * A Dataset's Blueprint as the face of its card on the Workspace overview (#204): the Mapping
 * panel's relation map, by the same layout and arrows (`mapLayout`, `ArrowLine`), with its counts,
 * and only to look at. Nothing in it is selected or corrected; that stays in the drawer's Mapping
 * panel. A face has more room than the panel's map, so the layout is given the face's own height.
 * Its chips are placed clear of the kinds and of each other, the arrows with the most links first
 * (`faceChips`), and a chip with no room is left to a screen reader as plain words, so a Dataset
 * with many relations still reads and its largest relations are always named.
 *
 * A kind opens its nodes and a relation its links on the Dataset's page (#205): `hrefOf` answers
 * where. Given none, the kinds and chips are plain marks. A Dataset's page draws the same map at
 * full size on its Mapping part (`height`), where a pick lights up what it stands for instead
 * (`picked`, `onPick`): the kinds and chips are then buttons, and nothing is corrected.
 */

const COPY = WORKSPACE_COPY.card;
const listFormat = new Intl.ListFormat("en", { type: "conjunction", style: "narrow" });
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The map's height for its width, in px: about two thirds of it, from 240 on a phone's card to 300
 * on a desktop's (the heights of #203's prototype). A Dataset with no kinds has no map to draw: its
 * face is a band with one sentence in it.
 */
const MIN_HEIGHT = 240;
const MAX_HEIGHT = 300;
const EMPTY_HEIGHT = 96;
const faceHeight = (width: number): number => Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, width * 0.64)));

/** A chip's rough size: its 10 px mono letters, its padding and border, and the air kept around it. */
const CHIP_CHAR = 6.1;
const CHIP_PAD = 14;
const CHIP_HALF_HEIGHT = 9;
const CHIP_AIR = 2;
/** A kind's name under (or over) its circle takes this much, in px (`kindBoxes` in `lensGeometry.ts`). */
const NAME_ROOM = 26;

const chipHalfWidth = (text: string): number => (text.length * CHIP_CHAR + CHIP_PAD) / 2;

const chipBoxAt = (at: Point, halfWidth: number): LabelBox => ({
  left: at.x - halfWidth - CHIP_AIR,
  right: at.x + halfWidth + CHIP_AIR,
  top: at.y - CHIP_HALF_HEIGHT - CHIP_AIR,
  bottom: at.y + CHIP_HALF_HEIGHT + CHIP_AIR,
});

/**
 * Where a loop's chip may go besides the spots along its line: right over its kind, right under
 * it, or beside it on the map's inner side, clear of the kind's name. A kind at the map's edge
 * turns its loop outwards, where there is no room for words: `mapLayout` puts the largest kind
 * there, so without these the chip of the arrow with the most links would be the one left out.
 */
const loopSpots = (kind: LensKind, side: NameSide, halfWidth: number, width: number): Point[] => {
  const reach = halfWidth + CHIP_AIR;
  const x = Math.min(Math.max(kind.x, reach), width - reach);
  const over = kind.y - kind.r - CHIP_HALF_HEIGHT - 2 * CHIP_AIR - (side === "above" ? NAME_ROOM : 0);
  const under = kind.y + kind.r + CHIP_HALF_HEIGHT + 2 * CHIP_AIR + (side === "below" ? NAME_ROOM : 0);
  const beside = kind.x < width / 2 ? kind.x + kind.r + reach + CHIP_AIR : kind.x - kind.r - reach - CHIP_AIR;
  return [
    { x, y: over },
    { x, y: under },
    { x: beside, y: kind.y - kind.r },
    { x: beside, y: kind.y + kind.r },
  ];
};

/**
 * Where the face's chips go. Each arrow takes the first spot along its line where its chip is
 * inside the map and covers no kind, no kind's name and no chip placed before it; a loop may also
 * sit by its kind (`loopSpots`). The arrows with the most links choose first, so they keep their
 * chips and the small ones give way: a chip with no spot left is tucked away, for a screen reader
 * only. One pass, in that order, is what keeps the promise: the lens's own `placeChips` tucks a
 * chip whose spots lie outside the map before the smaller ones are placed, and it never gets a
 * second turn.
 */
const faceChips = (
  layout: LensLayout,
  sides: ReadonlyMap<string, NameSide>,
  size: { width: number; height: number },
  chipText: (arrow: LensArrow) => string,
): ArrowGeometry[] => {
  const kinds = new Map(layout.datasets.flatMap((dataset) => dataset.kinds).map((kind) => [lensKindKey(kind), kind]));
  // Each kind's circle and its name; every chip placed joins them.
  const taken = mapLabelBoxes(layout, [], sides);
  const clear = (box: LabelBox): boolean =>
    box.left >= 0 &&
    box.top >= 0 &&
    box.right <= size.width &&
    box.bottom <= size.height &&
    !taken.some((other) => boxesOverlap(box, other));
  return arrowGeometry(layout, sides)
    .sort((a, b) => b.arrow.count - a.arrow.count)
    .map((entry): ArrowGeometry => {
      const { arrow } = entry;
      const halfWidth = chipHalfWidth(chipText(arrow));
      const loopOn = lensKindKey(arrow.from) === lensKindKey(arrow.to) ? kinds.get(lensKindKey(arrow.from)) : undefined;
      const spots = loopOn
        ? [...entry.spots, ...loopSpots(loopOn, sides.get(lensKindKey(loopOn)) ?? "below", halfWidth, size.width)]
        : entry.spots;
      const at = spots.find((spot) => clear(chipBoxAt(spot, halfWidth)));
      if (!at) return { ...entry, tucked: true };
      taken.push(chipBoxAt(at, halfWidth));
      return { arrow, path: entry.path, head: entry.head, spots: entry.spots, label: at };
    });
};

const kindNameIn = (view: MapView, key: string): string => view.kinds.find((kind) => kind.key === key)?.name ?? key;
const relationIn = (view: MapView, key: string) => view.relations.find((relation) => relation.key === key);
const relationNameIn = (view: MapView, key: string): string => relationIn(view, key)?.name ?? key;

/** What an arrow's chip shows: "contains · 59", or "3 within Part · 104" on a folded loop. */
const chipWords = (view: MapView, arrow: LensArrow): string =>
  arrow.folded !== undefined
    ? fillMessage(COPY.foldChip, {
        relations: arrow.folded,
        kind: kindNameIn(view, arrow.from.key),
        count: arrow.count.toLocaleString("en-US"),
      })
    : fillMessage(MAP_WORDS.arrowChip, {
        relation: relationNameIn(view, arrow.relation),
        count: arrow.count.toLocaleString("en-US"),
      });

/**
 * What a screen reader hears after an arrow's chip: the relations a fold stands for, or the kinds
 * at either end with what the relation means (": Part group contains Part"). A containment is said
 * from its parent, whichever way its links run.
 */
const restWords = (view: MapView, arrow: LensArrow): string => {
  if (arrow.folded !== undefined) {
    return fillMessage(COPY.foldRelations, {
      relations: listFormat.format((arrow.folds ?? []).map((inner) => relationNameIn(view, inner.relation))),
    });
  }
  const [from, to] =
    relationIn(view, arrow.relation)?.parentEnd === "target" ? [arrow.to, arrow.from] : [arrow.from, arrow.to];
  return fillMessage(COPY.arrowEnds, {
    from: kindNameIn(view, from.key),
    meaning: MEANING_WORDS[arrow.meaning],
    to: kindNameIn(view, to.key),
  });
};

/** A kind or a relation on the map, by the key its view names it with. */
export type MapPick = NonNullable<DatasetPageTarget["table"]>;

export interface BlueprintFaceProps {
  view: MapView;
  /** The figure's name, for a screen reader: "Blueprint of Wikidata, so far". */
  label: string;
  /** The small words over the map: "Blueprint", or "Blueprint, so far". A page says them itself. */
  eyebrow?: string;
  /** Said in place of the map when the Dataset has no kinds to draw. */
  empty: string;
  /** Where a kind's nodes or a relation's links open, or `null` where they open nowhere. */
  hrefOf?: (table: MapPick) => string | null;
  /** The map's height for its width, in px, when it has more room than a card's. */
  heightOf?: (width: number) => number;
  /** What is picked, lit up with what it touches; the rest is quiet. */
  picked?: MapPick | null;
  /** Makes the kinds and chips buttons that pick, in place of links. */
  onPick?: (pick: MapPick) => void;
  /** On the figure: a card's face has a rule under it, a page's map a frame around it. */
  className?: string;
}

/** A mark on the map: a button when it picks, a link when it leads somewhere, else itself. */
const Mark = ({
  href,
  onPick,
  pressed,
  unreachable,
  className,
  children,
}: {
  /** An unseen chip: still a link or button for a screen reader, but not a Tab stop with nothing to show. */
  unreachable?: boolean;
  href: string | null;
  onPick?: (() => void) | undefined;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}) => {
  if (onPick) {
    return (
      <button type="button" aria-pressed={pressed ?? false} onClick={onPick} tabIndex={unreachable ? -1 : undefined} className={cn(className, FOCUS)}>
        {children}
      </button>
    );
  }
  return href === null ? (
    <span className={className}>{children}</span>
  ) : (
    <Link to={href} tabIndex={unreachable ? -1 : undefined} className={cn(className, FOCUS)}>
      {children}
    </Link>
  );
};

/** The relations an arrow stands for: its own, or every one folded into it. */
const relationsOf = (arrow: LensArrow): string[] => (arrow.folds ?? [arrow]).map((inner) => inner.relation);

/** How an arrow is drawn for a pick, as the Mapping panel's map draws it: lit, quiet, or plain. */
const arrowState = (arrow: LensArrow, picked: MapPick | null | undefined): "selected" | "quiet" | "plain" => {
  if (!picked) return "plain";
  if (picked.type === "relation") return relationsOf(arrow).includes(picked.key) ? "selected" : "quiet";
  return arrow.from.key === picked.key || arrow.to.key === picked.key ? "plain" : "quiet";
};

/** What a fold's chip or an arrow's chip picks: a fold stands for its kind's own relations. */
const pickOf = (arrow: LensArrow): MapPick =>
  arrow.folded !== undefined ? { type: "kind", key: arrow.from.key } : { type: "relation", key: arrow.relation };

export const BlueprintFace = ({
  view,
  label,
  eyebrow,
  empty,
  hrefOf,
  heightOf = faceHeight,
  picked,
  onPick,
  className,
}: BlueprintFaceProps) => {
  const [boxRef, width] = useMapWidth();
  const height = view.kinds.length === 0 ? EMPTY_HEIGHT : heightOf(width);
  const { layout, sides, geometry } = useMemo(() => {
    // The relation map's own layout, at the face's height: more room than the panel's map has.
    const laidOut = mapLayout(view, width, height);
    const nameSides = kindNameSides(laidOut);
    return {
      layout: laidOut,
      sides: nameSides,
      geometry: faceChips(laidOut, nameSides, { width, height }, (arrow) => chipWords(view, arrow)),
    };
  }, [view, width, height]);
  const kinds = layout.datasets[0]?.kinds ?? [];

  return (
    <figure data-blueprint-face="" aria-label={label} className={cn("m-0 border-b border-border bg-background/50", className)}>
      {eyebrow ? (
        <figcaption className="px-3 pt-2.5 font-mono text-2xs uppercase leading-4 tracking-[0.08em] text-muted-foreground">
          {eyebrow}
        </figcaption>
      ) : null}
      <div ref={boxRef} className="relative w-full overflow-hidden" style={{ height }}>
        {kinds.length === 0 ? (
          <p className="absolute inset-0 flex items-center justify-center px-3 text-center text-sm text-muted-foreground">
            {empty}
          </p>
        ) : null}
        <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`}>
          {geometry.map((entry) => (
            <ArrowLine key={entry.arrow.id} entry={entry} state={arrowState(entry.arrow, picked)} />
          ))}
        </svg>
        {kinds.length > 0 ? (
          <ul aria-label={COPY.kinds}>
            {kinds.map((kind) => {
              const on = picked?.type === "kind" && picked.key === kind.key;
              return (
                <li
                  key={kind.key}
                  data-kind={kind.key}
                  style={{ left: kind.x - kind.r, top: kind.y - kind.r, width: kind.r * 2, height: kind.r * 2 }}
                  className="absolute"
                >
                  <Mark
                    href={hrefOf?.({ type: "kind", key: kind.key }) ?? null}
                    onPick={onPick ? () => onPick({ type: "kind", key: kind.key }) : undefined}
                    pressed={on}
                    className={cn(
                      "flex h-full w-full items-center justify-center rounded-full bg-card font-mono text-2xs text-muted-foreground shadow-sm transition-colors",
                      // A kind not picked steps back by its ring alone: its words keep their contrast.
                      on ? "border-2 border-ring" : picked?.type === "kind" ? "border-[1.5px] border-foreground/20" : "border-[1.5px] border-foreground/50",
                    )}
                  >
                    <span aria-hidden="true">{kind.count.toLocaleString("en-US")}</span>
                    <span className="sr-only">
                      {fillMessage(COPY.kind, { name: kind.name, count: kind.count.toLocaleString("en-US") })}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute left-1/2 max-w-[9rem] -translate-x-1/2 truncate whitespace-nowrap font-serif text-sm leading-4",
                        on ? "text-signal" : "text-foreground",
                        // Over its circle when an arrow comes in from straight below (`kindNameSides`).
                        sides.get(lensKindKey(kind)) === "above" ? "bottom-full mb-0.5" : "top-full mt-0.5",
                      )}
                    >
                      {kind.name}
                    </span>
                  </Mark>
                </li>
              );
            })}
          </ul>
        ) : null}
        {geometry.length > 0 ? (
          <ul aria-label={COPY.relations}>
            {geometry.map((entry) => {
              const { arrow } = entry;
              const chip = chipWords(view, arrow);
              // A fold stands for its kind's own relations: it opens the kind.
              const table = pickOf(arrow);
              const state = arrowState(arrow, picked);
              // What the chip picks is picked: its relation, or for a fold the kind it stands for.
              const on = picked?.type === table.type && picked.key === table.key;
              return (
                <li
                  key={arrow.id}
                  data-arrow-chip={arrow.folded !== undefined ? "fold" : arrow.relation}
                  data-links={arrow.count}
                  data-tucked={entry.tucked ? "true" : undefined}
                  // A name wider than the map ends in an ellipsis; its `title` and a screen reader have it whole.
                  style={
                    entry.tucked ? undefined : { left: entry.label.x, top: entry.label.y, maxWidth: chipMaxWidth(width) }
                  }
                  className={
                    // No clear spot on a crowded map: its arrow is still drawn, and a screen reader still has it.
                    entry.tucked
                      ? "sr-only"
                      : cn(
                          "absolute -translate-x-1/2 -translate-y-1/2 truncate rounded-full border bg-card/95 px-1.5 font-mono text-2xs leading-4 shadow-sm transition-colors",
                          on ? "border-ring text-signal" : state === "quiet" ? "border-border text-muted-foreground" : "border-border text-foreground",
                        )
                  }
                >
                  {/* A chip nobody can see is a link or a button like the rest (#219: a list
                      where some rows linked and some did not read as a bug), but out of the Tab
                      order, since it would be a stop with nothing to show for it. */}
                  <Mark
                    href={hrefOf?.(table) ?? null}
                    onPick={onPick ? () => onPick(table) : undefined}
                    unreachable={entry.tucked}
                    pressed={on}
                    className="rounded-full"
                  >
                    <span title={chip}>{chip}</span>
                    <span className="sr-only">{restWords(view, arrow)}</span>
                  </Mark>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </figure>
  );
};
