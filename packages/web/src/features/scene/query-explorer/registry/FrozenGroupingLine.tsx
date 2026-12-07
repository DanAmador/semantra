import { X } from "lucide-react";
import { useMemo } from "react";

import { removeLine } from "./queryLineCommands";

import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import { blockGroupingRefs, groupingRefsOf } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { specOfLine } from "@/features/shell/console/GroupingKeyWords";
import { cn } from "@/shared/lib/utils";

const ROW = "rounded-md border border-transparent px-2 py-1.5 hover:border-slate-700 hover:bg-slate-800/40";

const ICON_BUTTON =
  "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-500 transition-colors hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const USE_BUTTON =
  "inline-flex h-6 shrink-0 items-center rounded border border-slate-700 bg-transparent px-2 text-[12px] font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const KEPT_TITLE = "A copy of the Group by, kept so what names its Groups keeps working";

/** A frozen copy's use count (scene-chrome R23): the queries and Timelines that name it. */
const keptForLabel = (count: number): string => (count === 0 ? "kept, not used" : `kept for ${count}`);

/** A query's name as a row shows it: its label, else its handle. */
const queryLineTitle = (query: NamedQuery): string => query.label?.trim() || `@${query.handle}`;

/**
 * How many things name the copy: each query that reads it (`groupingRefsOf`: a Group's hide, a
 * path stop, a derived Source) and each Timeline with a Block that enables it
 * (`blockGroupingRefs`). Zero means it is listed only until removed by hand (spec CR6).
 */
const useKeptForCount = (line: GroupingQuery): number => {
  const queries = useNamedQueryStore((state) => state.queries);
  const sequences = useSequenceStore((state) => state.sequences);
  return useMemo(() => {
    const lines = [line];
    const byQueries = queries.filter((query) => query.id !== line.id && groupingRefsOf(query, lines).has(line.id)).length;
    const byTimelines = sequences.filter((sequence) => blockGroupingRefs([sequence], lines).has(line.id)).length;
    return byQueries + byTimelines;
  }, [queries, sequences, line]);
};

/**
 * A frozen copy of the Group by, as the Scene Queries Panel lists it (scene-chrome R23, ticket 072):
 * its words, how many things name it, Use (the live Group by takes its spec) and Remove (it and what
 * was made from it go, in one undo step). Read-only, with no switch: a copy draws nothing, so on and
 * off would mean nothing. Only the live Group by is edited, in the toolbar's Group menu. It wears the
 * Panel's slate rows, so a copy reads as one more row of that list.
 */
export const FrozenGroupingLine = ({ line }: { line: GroupingQuery }) => {
  const title = queryLineTitle(line);
  const spec = specOfLine(line);
  const words = printGrouping(spec);
  const keptFor = useKeptForCount(line);

  // One row while it fits; in a narrower Panel it wraps by whole parts, never inside one (#186).
  return (
    <div data-testid="grouping-line" data-query-id={line.id} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", ROW)}>
      <span className="min-w-0 whitespace-nowrap text-xs text-slate-200">{words}</span>
      <span title={KEPT_TITLE} className="whitespace-nowrap font-mono text-[12px] text-slate-400">
        {keptForLabel(keptFor)}
      </span>
      <span className="flex-1" />
      <button
        type="button"
        aria-label={`Use ${words} as the Group by`}
        onClick={() => void runQueryCommand({ family: "grouping", kind: "add", spec })}
        className={USE_BUTTON}
      >
        Use
      </button>
      <button type="button" aria-label={`Remove ${title}`} onClick={() => removeLine(line)} className={ICON_BUTTON}>
        <X aria-hidden className="h-3 w-3" />
      </button>
    </div>
  );
};
