import { ArrowUpRight, ChevronRight, FileJson, Globe } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Link } from "react-router-dom";

import { BlueprintGlyph } from "./BlueprintGlyph";
import { CapabilityChips } from "./CapabilityList";
import { EntryBadge } from "./EntryBadge";
import { GROUP_WORDS, LIBRARY_COPY } from "./libraryCopy";
import {
  entryBlueprint,
  entryCapabilities,
  entryDatasetsInScene,
  entryReads,
  entryTakes,
  entryTools,
  type EntryDataset,
  type LibraryEntry,
  type LibraryGroup,
} from "./libraryEntries";
import { useLibraryFocusStore } from "./libraryFocus";

import { datasetTone } from "@/features/datasets/drawer/datasetRows";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { entryPaneKey } from "@/features/datasets/drawer/datasetsDrawerStore";
import { usePaneId } from "@/features/datasets/drawer/paneId";
import { ROUTES } from "@/shared/config/routes";
import { cn } from "@/shared/lib/utils";

const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";

/** Your mappings share one of the Dataset tones; each Connector takes the next of the others. */
const MAPPING_TONE = 2;
const CONNECTOR_TONES = [0, 1, 3, 4] as const;

/**
 * One entry's closed row (#195): its Blueprint as a glyph, its name and badge, what it takes in a
 * line, and its Capabilities as chips. One that read, or fetches, a Dataset in the Scene says how
 * many. The whole row opens its pane; the name is the button.
 */
const EntryRow = ({
  entry,
  tone,
  selected,
  inScene,
  onPick,
}: {
  entry: LibraryEntry;
  tone: string;
  selected: boolean;
  /** How many Datasets it read, or fetches, have nodes in the Scene now. */
  inScene: number;
  onPick: () => void;
}) => {
  const paneId = usePaneId();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const Icon = entryReads(entry) ? FileJson : Globe;
  return (
    <li
      ref={ref}
      data-entry-row={entry.id}
      data-locked={entry.type === "connector" && entry.locked ? "true" : undefined}
      className={cn(
        "relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 rounded-[10px] p-2 transition-colors hover:bg-primary/[0.035]",
        selected && "bg-card shadow-[inset_0_0_0_1px_hsl(var(--border))]",
      )}
    >
      <BlueprintGlyph summary={entryBlueprint(entry)?.summary ?? null} tone={tone} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-pane-opener={entryPaneKey(entry.id)}
            aria-expanded={selected}
            aria-controls={selected ? paneId : undefined}
            onClick={onPick}
            // The name is the button, and its hit area is the whole row.
            className="min-w-0 truncate rounded-md text-left text-base font-medium text-foreground after:absolute after:inset-0 after:rounded-[10px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {entry.name}
          </button>
          <EntryBadge entry={entry} />
        </div>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
          <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 truncate">{entryTakes(entry).takes}</span>
        </p>
        {inScene > 0 ? (
          <p data-entry-in-scene="" className="mt-0.5 flex items-center gap-1.5 text-caption font-medium text-foreground">
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/70" />
            {fillPlural(LIBRARY_COPY.inSceneMark, inScene)}
          </p>
        ) : null}
        <CapabilityChips
          label={fillMessage(LIBRARY_COPY.canDoOf, { name: entry.name })}
          capabilities={entryCapabilities(entry)}
          tools={entryTools(entry)}
          className="mt-1.5"
        />
      </div>
      <ChevronRight
        aria-hidden="true"
        className={cn("mt-1.5 h-4 w-4", selected ? "text-foreground" : "text-muted-foreground/60")}
      />
    </li>
  );
};

const Group = ({
  group,
  tones,
  openedEntryId,
  datasetsOf,
  onPick,
}: {
  group: LibraryGroup;
  tones: ReadonlyMap<string, string>;
  openedEntryId: string | null;
  datasetsOf: (entry: LibraryEntry) => readonly EntryDataset[];
  onPick: (entryId: string) => void;
}) => {
  const headingId = useId();
  const words = GROUP_WORDS[group.id];
  return (
    // A group of the list, named by its heading: not a landmark of its own. Your mappings takes
    // focus once one of them is deleted (#196), so it can be focused, though not tabbed to.
    <div
      role="group"
      aria-labelledby={headingId}
      data-library-group={group.id}
      tabIndex={group.id === "mine" ? -1 : undefined}
      className="flex flex-col gap-1 rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 px-1">
        <h3 id={headingId} className={SUBHEAD}>
          {words.title}
        </h3>
        <p className="text-xs leading-snug text-muted-foreground">{words.says}</p>
      </div>
      {group.entries.length === 0 ? (
        <p className="px-1 text-caption leading-snug text-muted-foreground">{LIBRARY_COPY.noMappings}</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {group.entries.map((entry) => (
            <EntryRow
              key={entry.id}
              entry={entry}
              tone={tones.get(entry.id) ?? datasetTone(MAPPING_TONE)}
              selected={entry.id === openedEntryId}
              inScene={entryDatasetsInScene(datasetsOf(entry))}
              onPick={() => onPick(entry.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
};

/**
 * The drawer's Library face (#195): everything that can be added to the Scene, in groups (Official,
 * Private, Pro connectors, Your mappings). Picking an entry opens it in the drawer's pane.
 */
export const LibraryFace = ({
  groups,
  openedEntryId,
  datasetsOf,
  onPick,
}: {
  groups: readonly LibraryGroup[];
  openedEntryId: string | null;
  /** The Datasets an entry read, or fetches (`entryDatasets`). */
  datasetsOf: (entry: LibraryEntry) => readonly EntryDataset[];
  onPick: (entryId: string) => void;
}) => {
  // One of Your mappings was deleted from its pane, which went with it: focus comes to the list,
  // on Your mappings (#196, `libraryFocus.ts`). This runs before the drawer's own focus effect.
  const rootRef = useRef<HTMLDivElement>(null);
  const mineAsked = useLibraryFocusStore((state) => state.mineAsked);
  useEffect(() => {
    if (!mineAsked) return;
    rootRef.current?.querySelector<HTMLElement>('[data-library-group="mine"]')?.focus();
    useLibraryFocusStore.getState().mineTaken();
  }, [mineAsked]);
  const tones = new Map(
    groups
      .flatMap((group) => group.entries)
      .filter((entry) => entry.type === "connector")
      .map((entry, index) => [entry.id, datasetTone(CONNECTOR_TONES[index % CONNECTOR_TONES.length]!)]),
  );
  return (
    <div ref={rootRef} data-library="" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-2.5 pb-3 pt-2.5">
      {/* The Connectors page (#201): every Connector, each at an address of its own. */}
      <Link
        to={ROUTES.connectors}
        data-connectors-link=""
        className="-mb-1 inline-flex h-7 items-center gap-1 self-end rounded-md px-1.5 text-caption font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10"
      >
        {LIBRARY_COPY.connectorsPage} <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
      </Link>
      {groups.map((group) => (
        <Group key={group.id} group={group} tones={tones} openedEntryId={openedEntryId} datasetsOf={datasetsOf} onPick={onPick} />
      ))}
    </div>
  );
};
