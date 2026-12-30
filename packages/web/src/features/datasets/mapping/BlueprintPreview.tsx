import type { BlueprintSummary } from "@semantra/core";
import { useMemo } from "react";

import { MEANING_WORDS, summaryView } from "./mappingView";
import { ArrowLine, chipMaxWidth, chipSpot, MAP_HEIGHT, MAP_WORDS, mapLayout, useMapWidth } from "./RelationMap";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { arrowGeometry } from "@/features/datasets/lens/lensGeometry";
import type { LensArrow } from "@/features/datasets/lens/lensModel";
import { SCENE_NODE_TYPE_PALETTE } from "@/features/scene/canvas/sceneTheme";
import { cn } from "@/shared/lib/utils";

/**
 * A Blueprint drawn from its summary alone (#193): the kinds and relations a Ready mapping keeps
 * of the Dataset it was made on, with no files and no Dataset loaded. The Mapping panel's relation
 * map, by the same layout, arrows and chip spots (`mapLayout`, `ArrowLine`, `chipSpot`), but only
 * to look at: nothing in it is pressed or corrected, its kinds are one size and its chips carry no
 * counts, since a summary has none. It says it is a preview under the drawing.
 */

export const PREVIEW_WORDS = {
  label: "Blueprint preview",
  caption: "Preview. Its kinds and relations, drawn without loading anything.",
  empty: "This Blueprint has no kinds.",
  kinds: "Kinds",
  relations: "Relations",
  /**
   * After an arrow's name, for a screen reader: "contains: Part group contains Part". A containment
   * is said from its parent, whichever way its links run: "part_of: Manager contains Employee".
   */
  arrowEnds: ": {from} {meaning} {to}",
  /** After a fold's chip, for a screen reader: "3 within Part: clearance, interference, physical_contact". */
  foldRelations: ": {relations}",
} as const;

const listFormat = new Intl.ListFormat("en", { type: "conjunction", style: "narrow" });

export interface BlueprintPreviewProps {
  summary: BlueprintSummary;
  /** The map's height, in px: the Connector library's pane draws it larger (#195). */
  height?: number;
  /**
   * What is said under the drawing, in place of the preview's own words: what a sample is, for a
   * Connector that fetches. `null` says nothing there, where the words around it already do.
   */
  caption?: string | null;
  /**
   * Whether to draw kind names and relation chips (`true`, the default). Set `false` on a small
   * card face to draw plain coloured shapes with their links and no text.
   */
  labels?: boolean;
  className?: string;
}

const kindColor = (index: number): string =>
  SCENE_NODE_TYPE_PALETTE[index % SCENE_NODE_TYPE_PALETTE.length];

export const BlueprintPreview = ({
  summary,
  height = MAP_HEIGHT,
  caption = PREVIEW_WORDS.caption,
  labels = true,
  className,
}: BlueprintPreviewProps) => {
  const [boxRef, width] = useMapWidth();
  const view = useMemo(() => summaryView(summary), [summary]);
  const layout = useMemo(() => mapLayout(view, width, height), [view, width, height]);
  const geometry = useMemo(() => arrowGeometry(layout), [layout]);
  const kinds = layout.datasets[0]?.kinds ?? [];
  const kindName = (key: string) => view.kinds.find((kind) => kind.key === key)?.name ?? key;
  const relationOf = (key: string) => view.relations.find((relation) => relation.key === key);
  const relationName = (key: string) => relationOf(key)?.name ?? key;
  /** What an arrow's chip shows, and what a screen reader hears after it. */
  const wordsOf = (arrow: LensArrow): { chip: string; rest: string } => {
    if (arrow.folded !== undefined) {
      return {
        chip: fillMessage(MAP_WORDS.foldChip, { relations: arrow.folded, kind: kindName(arrow.from.key) }),
        rest: fillMessage(PREVIEW_WORDS.foldRelations, {
          relations: listFormat.format((arrow.folds ?? []).map((inner) => relationName(inner.relation))),
        }),
      };
    }
    // "Contains" is said of the parent: when the links run from child to parent, the ends swap.
    const [from, to] = relationOf(arrow.relation)?.parentEnd === "target" ? [arrow.to, arrow.from] : [arrow.from, arrow.to];
    return {
      chip: relationName(arrow.relation),
      rest: fillMessage(PREVIEW_WORDS.arrowEnds, {
        from: kindName(from.key),
        meaning: MEANING_WORDS[arrow.meaning],
        to: kindName(to.key),
      }),
    };
  };

  return (
    <figure data-blueprint-preview="" aria-label={PREVIEW_WORDS.label} className={cn("flex flex-col gap-1.5", className)}>
      <div
        ref={boxRef}
        // Dashed: a sketch of what would be read, not a Dataset in the Scene.
        className="relative w-full overflow-hidden rounded-lg border border-dashed border-border bg-background/60"
        style={{ height }}
      >
        {kinds.length === 0 ? (
          <p className="absolute inset-0 flex items-center justify-center px-3 text-center text-caption text-muted-foreground">
            {PREVIEW_WORDS.empty}
          </p>
        ) : null}
        <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${width} ${height}`}>
          {geometry.map((entry) => (
            <ArrowLine key={entry.arrow.id} entry={entry} state="plain" />
          ))}
        </svg>
        {kinds.length > 0 ? (
          <ul aria-label={labels ? PREVIEW_WORDS.kinds : undefined} aria-hidden={labels ? undefined : "true"}>
            {kinds.map((kind, index) => (
              <li
                key={kind.key}
                data-kind={kind.key}
                style={{
                  left: kind.x - kind.r,
                  top: kind.y - kind.r,
                  width: kind.r * 2,
                  height: kind.r * 2,
                  ...(labels ? undefined : { backgroundColor: kindColor(index) }),
                }}
                className={cn(
                  "absolute rounded-full border-[1.5px] shadow-sm",
                  labels ? "border-foreground/50 bg-card" : "border-foreground/25",
                )}
              >
                {labels ? (
                  <span className="absolute left-1/2 top-full mt-0.5 max-w-[9rem] -translate-x-1/2 truncate whitespace-nowrap font-serif text-sm leading-4 text-foreground">
                    {kind.name}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {labels && geometry.length > 0 ? (
          <ul aria-label={PREVIEW_WORDS.relations}>
            {geometry.map((entry) => {
              const { arrow } = entry;
              const words = wordsOf(arrow);
              const spot = chipSpot(entry.label, words.chip, width, height);
              return (
                <li
                  key={arrow.id}
                  data-arrow-chip={arrow.folded !== undefined ? "fold" : arrow.relation}
                  // A name wider than the map ends in an ellipsis; its `title` and a screen reader have it whole.
                  style={{ left: spot.x, top: spot.y, maxWidth: chipMaxWidth(width) }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 truncate rounded-full border border-border bg-card/95 px-1.5 font-mono text-2xs leading-4 text-foreground shadow-sm"
                >
                  <span data-chip-text="" title={words.chip}>
                    {words.chip}
                  </span>
                  <span className="sr-only">{words.rest}</span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {caption === null ? null : (
        <figcaption className="text-caption leading-snug text-muted-foreground">{caption}</figcaption>
      )}
    </figure>
  );
};
