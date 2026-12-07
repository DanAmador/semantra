import type { Blueprint } from "@semantra/core";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import type { ConnectorEntryKind, ConnectorTool } from "@/entities/query/model/connectorEntries";
import { isConsoleLine } from "@/entities/query/model/consoleLine";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isSerializableQuery, isUserQuery, queryRole } from "@/entities/query/model/queryOrigin";
import type { QuerySequence } from "@/entities/query/model/querySequence";
import type { DataSource } from "@/entities/source/sceneDataSourceStore";
import type { DatasetRowModel, DatasetType } from "@/features/datasets/drawer/datasetRows";
import type { Capability } from "@/features/datasets/library/capabilities";
import {
  entryTools,
  libraryEntryReading,
  type LibraryEntry,
  type LibraryGroup,
} from "@/features/datasets/library/libraryEntries";
import { VIEW_WORDS, type MapView } from "@/features/datasets/mapping/mappingView";

/**
 * The Workspace overview's view model (#204): the four figures of its strip, and one card per
 * Dataset in the Scene with what read it, its files, its counts, its Capabilities and its
 * Blueprint. Pure over its input; `useWorkspaceOverview` reads the input off the Scene's stores.
 * Read only: nothing here touches a Query or the Scene.
 */

/** The strip's four figures. Queries and Timelines are counts here and listed nowhere on the page. */
export interface OverviewFigures {
  datasets: number;
  imported: number;
  live: number;
  /** Datasets hidden in the Scene with their eye: none of their nodes count below. */
  hidden: number;
  /** Nodes and links the Datasets have in the Scene now. */
  nodes: number;
  links: number;
  /** The Queries a person made and sees as their own rows. */
  queries: number;
  /** The Timelines that hold at least one Block. */
  timelines: number;
}

/** One of a Dataset's files, as its chip shows it. */
export interface DatasetFile {
  name: string;
  /**
   * Its size as dropped, in bytes: noted at the drop or the file picker, and for a bundled sample
   * the size of what was fetched. Undefined when nothing noted it, and the chip then names the
   * file only.
   */
  bytes: number | undefined;
}

/**
 * What read a Dataset, from its own record and its entry in the Connector library
 * (`libraryEntryReading`, the one the drawer's pane links to). A Connector reads files with the
 * Ready mapping it carries, or fetches; files read with a Ready mapping no Connector carries were
 * read with one of Your mappings; files read with none had their Mapping inferred.
 */
export type DatasetReadBy =
  | { how: "connector"; by: "reading" | "fetching"; name: string; kind: ConnectorEntryKind }
  | { how: "your-mapping"; name: string }
  /** One of Your mappings read it, and was deleted since (#196): by the name it had. */
  | { how: "mapping-gone"; name: string }
  | { how: "inferred" };

export interface DatasetCounts {
  nodes: number;
  links: number;
  kinds: number;
  relations: number;
}

export interface DatasetCardModel {
  sourceId: string;
  name: string;
  /** The Dataset's colour, as the Scene card and the drawer show it. */
  tone: string;
  /**
   * Live, or Imported: the one fact the card's tag, its "Blueprint, so far", its "so far" counts,
   * its "No files. It is fetched." and the strip's "N imported, M live" all read ({@link isLive}).
   */
  type: DatasetType;
  /** Hidden in the Scene with its eye (its load Query is off): none of it is in the Scene. */
  hidden: boolean;
  /** Null when nothing says: an imported Dataset whose files are no longer loaded in this tab. */
  readBy: DatasetReadBy | null;
  /** Its files in the order they were read; none for a live Dataset, which has no files. */
  files: DatasetFile[];
  /** One of the app's own samples, which comes back on its own after a reload. */
  bundledSample: boolean;
  counts: DatasetCounts;
  /** Its Capabilities, in the order their chips read: the ones the drawer's pane lists for it. */
  capabilities: Capability[];
  /** The Tools the Connector that read it adds of its own, as its entry names them. */
  tools: readonly ConnectorTool[];
  /** Its Blueprint as the relation map draws it, counts and all. */
  blueprint: MapView;
  /** The drawer's own row for it: what Hide and Remove on the card act on. */
  row: DatasetRowModel;
}

export interface WorkspaceOverviewModel {
  figures: OverviewFigures;
  /** How many Datasets have nodes in the Scene, as the Datasets drawer counts them. */
  inScene: number;
  datasets: DatasetCardModel[];
}

export interface WorkspaceOverviewInput {
  /** The Datasets drawer's rows: one per Dataset, in arrival order. */
  rows: readonly DatasetRowModel[];
  sources: ReadonlyMap<string, Pick<DataSource, "connectorId">>;
  /** The imported Datasets whose files are loaded in this session, by Dataset id. */
  imported: ReadonlyMap<string, Pick<ImportedDataset, "files" | "readWith" | "blueprint">>;
  /** The Blueprint of what the Scene holds of a Dataset that keeps none of its own (a live one). */
  sceneBlueprints: ReadonlyMap<string, Blueprint>;
  /** The Connector library's groups (`libraryGroups`): the Connectors this build has, and Your mappings. */
  library: readonly LibraryGroup[];
  /** What a Dataset offers, as a person is told (`datasetCapabilities`). */
  capabilitiesOf: (connectorId: DataSource["connectorId"], sourceId: string) => Capability[];
  isBundledSample: (datasetName: string) => boolean;
  queries: readonly NamedQuery[];
  sequences: readonly Pick<QuerySequence, "blocks">[];
}

const NO_BLUEPRINT: Blueprint = { kinds: [], relations: [], fields: [] };

/**
 * A Blueprint as the relation map draws it (`MapView`): its kinds and relations with their counts,
 * keyed by the names the Dataset shows them under. A containment keeps which end is the parent.
 */
export const blueprintMapView = (blueprint: Blueprint, title: string): MapView => ({
  title,
  kinds: blueprint.kinds.map((kind) => ({
    key: kind.name,
    name: kind.name || VIEW_WORDS.unnamedKind,
    count: kind.count,
  })),
  relations: blueprint.relations.map((relation) => ({
    key: relation.name,
    name: relation.name || VIEW_WORDS.unnamedRelation,
    meaning: relation.character,
    ...(relation.character === "containment" ? { parentEnd: relation.parentEnd } : {}),
    pairs: relation.pairs.map((pair) => ({ from: pair.from, to: pair.to, count: pair.count })),
  })),
});

/**
 * Is this one of the Queries a person made and sees as their own rows? The guard the Timeline's
 * capture and undo share (`querySequence.ts`, `queryHistoryStore.ts`): not transient, not the
 * system's, and not the selection's own row, which claims a user origin.
 */
export const isOwnQuery = (query: NamedQuery): boolean =>
  isSerializableQuery(query) && isUserQuery(query) && queryRole(query) === "structural";

/**
 * Is this Dataset live: fetched by a Connector, on demand, with no files of its own? The one place
 * that decides it for the page. A Dataset's entry in the Connector library says how it works, so a
 * Connector that fetches through the server is live as one that fetches in the browser is; a
 * Dataset with no entry falls back to what its row says.
 */
const isLive = (row: DatasetRowModel, entry: LibraryEntry | undefined): boolean =>
  entry?.type === "connector"
    ? entry.connector.working.by === "fetching" && !entry.connector.working.readyMapping
    : entry === undefined && row.type === "Live";

const datasetCard = (row: DatasetRowModel, input: WorkspaceOverviewInput): DatasetCardModel => {
  const connectorId = input.sources.get(row.sourceId)?.connectorId;
  const dataset = row.datasetId ? input.imported.get(row.datasetId) : undefined;
  // Its entry in the library: the Connector or the mapping whose Ready mapping read its files,
  // else the Connector it is fetched through.
  const entry = libraryEntryReading(input.library, { readyMappingId: dataset?.readWith?.id, connectorId });
  const live = isLive(row, entry);
  let readBy: DatasetReadBy | null = null;
  if (entry?.type === "connector") {
    readBy = { how: "connector", by: entry.connector.working.by, name: entry.name, kind: entry.connector.kind };
  } else if (entry?.type === "mapping") {
    // One of Your mappings, by the name it has now: a rename reads nothing again (#196).
    readBy = { how: "your-mapping", name: entry.name };
  } else if (dataset) {
    // Read with a Ready mapping the library no longer has (one of Your mappings, deleted since,
    // #196), or with none.
    readBy = dataset.readWith ? { how: "mapping-gone", name: dataset.readWith.name } : { how: "inferred" };
  }
  const blueprint = dataset?.blueprint ?? input.sceneBlueprints.get(row.sourceId) ?? NO_BLUEPRINT;
  return {
    sourceId: row.sourceId,
    name: row.name,
    tone: row.tone,
    type: live ? "Live" : "Imported",
    hidden: !row.loadEnabled,
    readBy,
    files: live ? [] : (dataset?.files ?? []).map((file) => ({ name: file.name, bytes: file.bytes })),
    bundledSample: input.isBundledSample(row.name),
    counts: {
      // An imported Dataset's own size, whether or not the Scene shows all of it.
      nodes: row.ownCounts?.nodes ?? row.nodeCount,
      links: row.ownCounts?.links ?? row.linkCount,
      kinds: blueprint.kinds.length,
      relations: blueprint.relations.length,
    },
    capabilities: connectorId ? input.capabilitiesOf(connectorId, row.sourceId) : [],
    tools: entry ? entryTools(entry) : [],
    blueprint: blueprintMapView(blueprint, row.name),
    row,
  };
};

/** The card model's sort: Datasets with nodes first, the empty ones after, each in arrival order. */
const withDataFirst = (cards: DatasetCardModel[]): DatasetCardModel[] =>
  [...cards].sort((a, b) => Number(b.counts.nodes > 0) - Number(a.counts.nodes > 0));

/** The overview of a Workspace: its figures, and a card per Dataset, those with data first. */
export const workspaceOverview = (input: WorkspaceOverviewInput): WorkspaceOverviewModel => {
  const { rows } = input;
  const datasets = withDataFirst(rows.map((row) => datasetCard(row, input)));
  // Counted from the cards, so the strip and a card never say two things of one Dataset.
  const live = datasets.filter((dataset) => dataset.type === "Live").length;
  return {
    figures: {
      datasets: datasets.length,
      imported: datasets.length - live,
      live,
      hidden: datasets.filter((dataset) => dataset.hidden).length,
      nodes: rows.reduce((sum, row) => sum + row.nodeCount, 0),
      links: rows.reduce((sum, row) => sum + row.linkCount, 0),
      // A person's queries (`isConsoleLine`), their hides among them, less the frozen copies of the
      // Group by, which Scene Queries lists but this figure does not count. A transient row (the
      // composer's preview while it is typed) is never saved, so the Workspace's figure leaves it out.
      queries: input.queries.filter(
        (query) => isSerializableQuery(query) && isConsoleLine(query) && query.producer.kind !== "grouping",
      ).length,
      timelines: input.sequences.filter((sequence) => sequence.blocks.length > 0).length,
    },
    inScene: rows.filter((row) => row.nodeCount > 0).length,
    datasets,
  };
};
