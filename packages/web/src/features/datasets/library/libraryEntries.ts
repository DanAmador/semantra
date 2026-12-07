import type { BlueprintSummary, ReadyMapping } from "@semantra/core";
import { useMemo } from "react";

import { entryOffers, fileCapabilities, offeredCapabilities, type Capability } from "./capabilities";
import { LIBRARY_COPY, type LibraryGroupId } from "./libraryCopy";

import { useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import type { ConnectorId } from "@/entities/query/model/connector";
import {
  connectorAvailability,
  connectorEntries,
  type ConnectorAvailabilityInput,
  type ConnectorEntry,
  type ConnectorTool,
} from "@/entities/query/model/connectorEntries";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { assertNever } from "@/shared/lib/assertNever";

/**
 * The Connector library (CONTEXT.md; #195): everything that can be added to a Scene, in one list.
 * Official Connectors, the private Connectors this build has, Pro connectors (shown locked without
 * Pro) and, last, Your mappings. Community connectors are not listed until they ship.
 *
 * Pure over its inputs: the Connector entries (`connectorEntries()`, which holds a private one
 * only once its pack registered it) and the Ready mappings a person saved. Everything the library
 * says of a Connector is read from its entry, so nothing here names one.
 */

export type LibraryEntry =
  | {
      type: "connector";
      /** The library's own id for it: {@link libraryConnectorId}. */
      id: string;
      group: Exclude<LibraryGroupId, "mine">;
      name: string;
      connector: ConnectorEntry;
      /** A Pro connector without Pro: shown, but it cannot be used. */
      locked: boolean;
    }
  | {
      type: "mapping";
      /** The library's own id for it: {@link libraryMappingId}. */
      id: string;
      group: "mine";
      name: string;
      ready: ReadyMapping;
    };

export interface LibraryGroup {
  id: LibraryGroupId;
  entries: LibraryEntry[];
}

/** A Connector's id in the library, apart from a saved mapping's whatever their own ids are. */
export const libraryConnectorId = (connectorEntryId: string): string => `connector:${connectorEntryId}`;

/** One of Your mappings' id in the library. */
export const libraryMappingId = (readyMappingId: string): string => `mapping:${readyMappingId}`;

const CONNECTOR_GROUPS = ["official", "private", "pro"] as const;

/** Connectors that read files before the ones that fetch, each in the entries' own order. */
const readersFirst = (entries: readonly LibraryEntry[]): LibraryEntry[] => {
  const reads = (entry: LibraryEntry) => entry.type === "mapping" || entry.connector.working.by === "reading";
  return [...entries.filter(reads), ...entries.filter((entry) => !reads(entry))];
};

/**
 * The library's groups, in the order they are listed: Official, Private, Pro connectors, Your
 * mappings. A Connector that is absent here (a private one this build does not have) is in no
 * group, and a group of Connectors with none is left out. Your mappings is always there, last.
 */
export const libraryGroups = (input: {
  connectors: readonly ConnectorEntry[];
  /** The Ready mappings the person saved, newest first. */
  saved: readonly ReadyMapping[];
  /** Where availability is checked; this build and this visitor by default. */
  availability?: ConnectorAvailabilityInput;
}): LibraryGroup[] => {
  const connectors = input.connectors.flatMap((connector): LibraryEntry[] => {
    const availability = connectorAvailability(connector, input.availability);
    if (availability === "absent") return [];
    return [
      {
        type: "connector",
        id: libraryConnectorId(connector.id),
        group: connector.kind,
        name: connector.name,
        connector,
        locked: availability === "locked",
      },
    ];
  });
  const groups: LibraryGroup[] = CONNECTOR_GROUPS.map((id) => ({
    id,
    entries: readersFirst(connectors.filter((entry) => entry.group === id)),
  })).filter((group) => group.entries.length > 0);
  const mine: LibraryEntry[] = input.saved.map((ready) => ({
    type: "mapping",
    id: libraryMappingId(ready.id),
    group: "mine",
    name: ready.name,
    ready,
  }));
  return [...groups, { id: "mine", entries: mine }];
};

export const libraryEntryCount = (groups: readonly LibraryGroup[]): number =>
  groups.reduce((sum, group) => sum + group.entries.length, 0);

export const libraryEntryById = (groups: readonly LibraryGroup[], id: string | null): LibraryEntry | undefined =>
  id === null ? undefined : groups.flatMap((group) => group.entries).find((entry) => entry.id === id);

/**
 * The library's id of what reads a Dataset: the Connector or the saved mapping whose Ready mapping
 * read its files (`readyMappingId`), else the Connector its code connector fetches through.
 */
export const libraryEntryReading = (
  groups: readonly LibraryGroup[],
  read: { readyMappingId?: string | null; connectorId?: string },
): LibraryEntry | undefined =>
  groups
    .flatMap((group) => group.entries)
    .find((entry) => {
      if (entry.type === "mapping") return entry.ready.id === read.readyMappingId;
      const { working } = entry.connector;
      return working.readyMapping
        ? working.readyMapping.id === read.readyMappingId
        : !read.readyMappingId && working.connectorId === read.connectorId;
    });

/** The library's groups, live: recomputed when a mapping is saved. The Connector entries are fixed once the app has booted. */
export const useLibraryGroups = (): LibraryGroup[] => {
  const saved = useSavedMappingsStore((state) => state.saved);
  return useMemo(() => libraryGroups({ connectors: connectorEntries(), saved }), [saved]);
};

/** The Ready mapping an entry reads files with; none for a Connector that fetches. */
export const entryReadyMapping = (entry: LibraryEntry): ReadyMapping | null =>
  entry.type === "mapping" ? entry.ready : entry.connector.working.by === "reading" ? entry.connector.working.readyMapping : null;

/**
 * The Ready mapping an entry's Datasets were read with: the one it reads drops with, or the one a
 * Connector that fetches reads what it fetched with (GitHub). None for a Connector that only fetches.
 */
const entryReadsWith = (entry: LibraryEntry): ReadyMapping | null =>
  entryReadyMapping(entry) ?? (entry.type === "connector" ? (entry.connector.working.readyMapping ?? null) : null);

/**
 * The Blueprint an entry draws (#193): its Ready mapping's summary, or for a Connector that
 * fetches, the sample its entry carries, with what to say under it. `null` when it has neither (a
 * mapping saved before summaries were kept).
 */
export const entryBlueprint = (entry: LibraryEntry): { summary: BlueprintSummary; sample?: string } | null => {
  // A Connector that fetches and then reads draws the Ready mapping it reads with, as one that reads drops does.
  const ready = entryReadsWith(entry);
  if (ready) return ready.summary ? { summary: ready.summary } : null;
  const sample = entry.type === "connector" ? entry.connector.library?.sample : undefined;
  return sample ? { summary: sample.summary, sample: sample.says } : null;
};

/** An entry's Capabilities: its code connector's, or for a saved mapping, those of the one that reads files. */
export const entryCapabilities = (entry: LibraryEntry): Capability[] =>
  entry.type === "connector"
    ? entryOffers(offeredCapabilities(entry.connector.working.connectorId), entry.connector)
    : fileCapabilities();

/** The Tools an entry adds of its own. */
export const entryTools = (entry: LibraryEntry): readonly ConnectorTool[] =>
  entry.type === "connector" ? (entry.connector.library?.tools ?? []) : [];

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

/** What a saved mapping takes, from the shape it fits: a line for its row, a sentence for its pane. */
const mappingTakes = (ready: ReadyMapping): { takes: string; about: string } => {
  const files = ready.shape.length;
  const keys = ready.shape[0]?.keys ?? [];
  if (files === 1 && keys.length > 0) {
    const slots = { keys: listFormat.format(keys) };
    return {
      takes: fillPlural(LIBRARY_COPY.mappingTakes, 1, slots),
      about: fillPlural(LIBRARY_COPY.mappingAbout, 1, slots),
    };
  }
  return {
    takes: fillPlural(LIBRARY_COPY.mappingTakesPlain, Math.max(1, files)),
    about: fillPlural(LIBRARY_COPY.mappingAboutPlain, Math.max(1, files)),
  };
};

/** What a Connector takes when its entry brings no words of its own: said from what it takes. */
const connectorTakes = ({ takes }: ConnectorEntry): { takes: string; about: string } => {
  switch (takes.kind) {
    case "files":
      return {
        takes: fillMessage(LIBRARY_COPY.takesFiles, { files: takes.files }),
        about: fillMessage(LIBRARY_COPY.aboutFiles, { files: takes.files }),
      };
    case "search":
      return { takes: LIBRARY_COPY.takesSearch, about: LIBRARY_COPY.aboutSearch };
    case "url":
      return { takes: LIBRARY_COPY.takesUrl, about: LIBRARY_COPY.aboutUrl };
    case "connect":
      return { takes: LIBRARY_COPY.takesConnect, about: LIBRARY_COPY.aboutConnect };
    default:
      return assertNever(takes);
  }
};

/** What an entry takes: a line for its closed row, and a sentence or two for its pane. */
export const entryTakes = (entry: LibraryEntry): { takes: string; about: string } => {
  if (entry.type === "mapping") return mappingTakes(entry.ready);
  const { library } = entry.connector;
  return library ? { takes: library.takes, about: library.about } : connectorTakes(entry.connector);
};

/** A Dataset that an entry read, or fetches: which one, and from which files. */
export interface EntryDataset {
  sourceId: string;
  name: string;
  /** The files it was read from, by name, in the order read. None for one that is fetched. */
  fileNames: readonly string[];
  /** Its nodes in the Scene now: none for one hidden with its eye, or with nothing fetched yet. */
  nodeCount: number;
}

/**
 * The Datasets an entry accounts for (#195), in the order of the In the Scene face's rows, so the
 * library says which files are read with what. An entry that reads files lists the Datasets its
 * Ready mapping read, each with its files. A Connector that fetches lists the Datasets fetched
 * through its code connector. A Dataset read as the data suggests, with no Ready mapping, is listed
 * under no entry. One with no node in the Scene is listed too, since its files are still read with
 * the entry; {@link entryDatasetsInScene} counts the ones a person can see.
 */
export const entryDatasets = (
  entry: LibraryEntry,
  rows: readonly DatasetRowModel[],
  /** The code connector each Dataset in the Scene goes through, by source id. */
  connectors: ReadonlyMap<string, { connectorId: ConnectorId }>,
): EntryDataset[] => {
  // A Connector that fetches and keeps what it fetched as files (GitHub) owns the Datasets its Ready mapping read, not every one of its code connector's.
  const ready = entryReadsWith(entry);
  const reads = (row: DatasetRowModel): boolean => {
    if (ready) return row.readWith?.id === ready.id;
    return entry.type === "connector" && connectors.get(row.sourceId)?.connectorId === entry.connector.working.connectorId;
  };
  return rows
    .filter(reads)
    .map((row) => ({ sourceId: row.sourceId, name: row.name, fileNames: row.fileNames ?? [], nodeCount: row.nodeCount }));
};

/** How many of an entry's Datasets have nodes in the Scene now: what its closed row counts. */
export const entryDatasetsInScene = (datasets: readonly EntryDataset[]): number =>
  datasets.filter((dataset) => dataset.nodeCount > 0).length;

/** Whether an entry reads dropped files (with the Ready mapping it carries) or fetches. */
export const entryReads = (entry: LibraryEntry): boolean => entryReadyMapping(entry) !== null;

const KIND_WORDS: Readonly<Record<LibraryGroupId, string>> = {
  official: LIBRARY_COPY.kindOfficial,
  private: LIBRARY_COPY.kindPrivate,
  pro: LIBRARY_COPY.kindPro,
  mine: LIBRARY_COPY.kindMine,
};

const META_WORDS: Readonly<Record<LibraryGroupId, string>> = {
  official: LIBRARY_COPY.metaOfficial,
  private: LIBRARY_COPY.metaPrivate,
  pro: LIBRARY_COPY.metaPro,
  mine: LIBRARY_COPY.metaMine,
};

/** What an entry is and how it works, over its name: "Official connector · reads files". In the drawer's pane and on its page (#201). */
export const entryEyebrow = (entry: LibraryEntry): string =>
  fillMessage(LIBRARY_COPY.eyebrow, {
    kind: KIND_WORDS[entry.group],
    way: entryReads(entry) ? LIBRARY_COPY.wayReads : LIBRARY_COPY.wayFetches,
  });

/** Who made an entry and keeps it: "Official. Made and kept up by Semantra." */
export const entryMeta = (entry: LibraryEntry): string => META_WORDS[entry.group];

/** Why an entry lacks the Capabilities it lacks: its own words, else the library's. */
export const entryNotOffered = (entry: LibraryEntry): string => {
  const own = entry.type === "connector" ? entry.connector.library?.notOffered : undefined;
  if (own) return own;
  return entryReads(entry) ? LIBRARY_COPY.notOfferedFiles : fillMessage(LIBRARY_COPY.notOffered, { name: entry.name });
};
