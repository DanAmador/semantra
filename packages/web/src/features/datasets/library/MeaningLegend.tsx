import type { RelationCharacter } from "@semantra/core";

import { LIBRARY_COPY } from "./libraryCopy";

import { MEANING_STROKE } from "@/features/datasets/lens/lensGeometry";
import { MEANING_ORDER, MEANING_WORDS } from "@/features/datasets/mapping/mappingView";
import { cn } from "@/shared/lib/utils";

/** A short sample of a meaning's line, as the map draws it: in a legend, and beside a relation's name (#205). */
export const MeaningMark = ({ meaning, className }: { meaning: RelationCharacter; className?: string }) => {
  const stroke = MEANING_STROKE[meaning];
  return (
    <svg aria-hidden="true" width="26" height="10" viewBox="0 0 26 10" className={cn("shrink-0 text-foreground", className)}>
      <line
        x1="1"
        y1="5"
        x2={stroke.head ? 19 : 25}
        y2="5"
        stroke="currentColor"
        strokeOpacity={0.75}
        strokeWidth={stroke.width}
        strokeDasharray={stroke.dash}
        strokeLinecap={stroke.cap}
      />
      {stroke.head ? (
        <polygon
          points="25,5 19,1.8 19,8.2"
          fill={stroke.head === "filled" ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth={1.1}
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
};

/** What the lines of a Blueprint preview mean: the marks it uses, each with its word. */
export const MeaningLegend = ({
  summary,
  className,
}: {
  /** The relations whose meanings it names: a Blueprint summary's, or a map's own. */
  summary: { relations: readonly { character: RelationCharacter }[] };
  className?: string;
}) => {
  const used = MEANING_ORDER.filter((meaning) => summary.relations.some((relation) => relation.character === meaning));
  if (used.length === 0) return null;
  return (
    <ul aria-label={LIBRARY_COPY.legend} className={cn("flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground", className)}>
      {used.map((meaning) => (
        <li key={meaning} className="inline-flex items-center gap-1.5">
          <MeaningMark meaning={meaning} />
          {MEANING_WORDS[meaning]}
        </li>
      ))}
    </ul>
  );
};
