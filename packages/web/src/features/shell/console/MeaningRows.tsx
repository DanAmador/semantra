import { Minus, Plus } from "lucide-react";

import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { datasetMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { MAX_NOTE_GROUPS, MIN_NOTE_GROUPS } from "@/entities/query/model/noteGroups";
import { activeNoteGroups } from "@/entities/query/model/oneGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { groupNotesByMeaning, type GroupableDataset } from "@/features/scene/query-explorer/noteGroupsDoor";
import { useNoteGroupsRequestStore } from "@/features/scene/query-explorer/noteGroupsRequest";
import { cn } from "@/shared/lib/utils";

/** What the menu's search finds the row by. */
const WORDS = ["meaning", "similar", "topic", "notes"];

/** Whether a search in the Group menu keeps the Meaning rows. */
export const matchesMeaning = (query: string): boolean =>
  query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => WORDS.some((known) => known.startsWith(word)));

const STEP =
  "inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-primary/[0.06] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

/** How many groups: a step at a time, no more than there are notes to put in them. */
const GroupCount = ({ datasetId, count }: { datasetId: string; count: number }) => {
  const dataset = getImportedDataset(datasetId);
  const notes = (dataset && datasetMeaning(dataset)?.vectors.size) ?? MAX_NOTE_GROUPS;
  const shown = Math.min(count, notes);
  const set = (next: number) => void groupNotesByMeaning(datasetId, next);
  return (
    <span role="group" aria-label="Number of groups" className="flex items-center pr-1">
      <button type="button" aria-label="Fewer groups" disabled={shown <= MIN_NOTE_GROUPS} onClick={() => set(shown - 1)} className={STEP}>
        <Minus aria-hidden className="h-3.5 w-3.5" />
      </button>
      <span aria-live="polite" className="w-5 text-center font-mono text-xs text-foreground">
        {shown}
      </span>
      <button type="button" aria-label="More groups" disabled={shown >= Math.min(MAX_NOTE_GROUPS, notes)} onClick={() => set(shown + 1)} className={STEP}>
        <Plus aria-hidden className="h-3.5 w-3.5" />
      </button>
    </span>
  );
};

/**
 * The Group menu's Meaning row, one per Dataset with notes: a choice like the keys beside it, and
 * while it is the one, how many groups it makes. `rowClassName` is the menu's own row look.
 */
export const MeaningRow = ({
  dataset,
  named,
  rowClassName,
}: {
  dataset: GroupableDataset;
  /** The Dataset's name is on the row: there are several with notes. */
  named: boolean;
  rowClassName: string;
}) => {
  const active = useNamedQueryStore((state) => activeNoteGroups(state.queries));
  const waiting = useNoteGroupsRequestStore((state) => state.request?.datasetId === dataset.datasetId);
  const checked = active?.producer.datasetId === dataset.datasetId;
  return (
    <div className={cn("flex shrink-0 items-center rounded-[7px]", checked && "bg-primary/[0.07]")}>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={checked}
        onClick={() => {
          if (!checked && !waiting) void groupNotesByMeaning(dataset.datasetId);
        }}
        className={cn(rowClassName, "min-w-0 flex-1")}
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-foreground">{named ? `Meaning · ${dataset.name}` : "Meaning"}</span>
          <span className="block truncate text-xs text-muted-foreground">Notes about the same things</span>
        </span>
        {waiting ? <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">waiting</span> : null}
      </button>
      {checked ? <GroupCount datasetId={dataset.datasetId} count={active.producer.count} /> : null}
    </div>
  );
};
