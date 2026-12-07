import type { ReadyMapping } from "@semantra/core";
import { useMemo } from "react";

import { DATASETS_COPY, fillMessage, fillPlural } from "./datasetsCopy";

import { useGraphStore } from "@/entities/brain/store";
import type { ImportedDataset, OpenedFrom } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { readWithNow, useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore, type DataSource } from "@/entities/source/sceneDataSourceStore";
import { isLiveConnector } from "@/features/shell/model/datasetLiveness";

/**
 * The Datasets drawer's rows (#88): one per attached source, read from the source store, the
 * query store and the graph store's per-source index. Pure over its inputs; `useDatasetRows`
 * wires the stores. The top-left card names a few of them (`cardDatasets`).
 */

export type DatasetType = "Imported" | "Live";

/** An imported Dataset's own size: its stacked files, and the nodes and links read from them. */
export interface DatasetCounts {
  files: number;
  nodes: number;
  links: number;
}

export interface DatasetRowModel {
  sourceId: string;
  name: string;
  type: DatasetType;
  /** The Dataset's colour, by arrival order; the lens paints its territory with it. */
  tone: string;
  nodeCount: number;
  linkCount: number;
  /** Its load Query, which the row's eye switches; null when it has none. */
  loadQueryId: string | null;
  loadEnabled: boolean;
  /** Set for imported Datasets. */
  datasetId: string | null;
  /**
   * An imported Dataset's own counts, whether or not the Scene shows it (a hidden one still reads
   * "2 files · 71 nodes"). Only while its files are loaded in this session; never for a Live one.
   * `nodeCount` and `linkCount` stay what the Scene shows.
   */
  ownCounts?: DatasetCounts;
  /**
   * What read an imported Dataset's files (#195): a Connector's Ready mapping or one of Your
   * mappings, by id and name, or `null` when its Mapping was inferred. Only while its files are
   * loaded in this session; never for a Live one.
   */
  readWith?: DatasetReadWith | null;
  /** An imported Dataset's files by name, in the order they were read. Only while they are loaded in this session. */
  fileNames?: readonly string[];
  /**
   * A folder's file opened under its file node (065): the folder's Dataset and the file's path. The
   * drawer lists its row under the folder's (`nestOpenedRows`). Only while it is loaded in this session.
   */
  openedFrom?: OpenedFrom;
}

/** The Ready mapping that read a Dataset's files: its id, and the name a person reads. */
export interface DatasetReadWith {
  id: string;
  name: string;
  /** One of Your mappings, deleted since (#196): `name` is the one it had (`readWithNow`). */
  gone?: true;
}

/** How an imported Dataset's files were read: which files, and with what. */
export interface DatasetRead {
  readWith: DatasetReadWith | null;
  fileNames: readonly string[];
  /** Where it was opened from, when it is a folder's file opened under its node (065). */
  openedFrom?: OpenedFrom;
}

/**
 * Mid-tone paper-and-ink hues (the Datasets prototype's, lifted to read on the dark card too):
 * each keeps at least 3:1 against the light card (#fffefa) and the dark card (#23221d). None is
 * near the signal colour, which stays for focus and changes.
 */
const DATASET_TONES = ["#6b8f5e", "#5d7fa6", "#b07c38", "#8a6ea0", "#a86060"] as const;

/** A few paper-and-ink hues that read in light and dark mode, cycling by arrival index. */
export const datasetTone = (index: number): string =>
  DATASET_TONES[((index % DATASET_TONES.length) + DATASET_TONES.length) % DATASET_TONES.length]!;

/** The remote `load` Query bound to this source, if any (the first, in query order). */
const loadQueryFor = (sourceId: string, queries: readonly NamedQuery[]): NamedQuery | undefined =>
  queries.find(
    (query) =>
      query.producer.kind === "remote" &&
      query.producer.plan.sourceId === sourceId &&
      query.producer.plan.operation.kind === "load" &&
      query.producer.plan.operation.within === undefined,
  );

/** One row per attached source, in arrival order. */
export const datasetRows = (input: {
  sources: ReadonlyMap<string, DataSource>;
  queries: readonly NamedQuery[];
  nodeCounts: ReadonlyMap<string, number>;
  linkCounts: ReadonlyMap<string, number>;
  /** Imported Datasets' own counts, by dataset id (`importedDatasetCounts`). */
  importedCounts?: ReadonlyMap<string, DatasetCounts>;
  /** Which files each imported Dataset was read from, and with what, by dataset id (`importedDatasetReads`). */
  importedReads?: ReadonlyMap<string, DatasetRead>;
}): DatasetRowModel[] =>
  Array.from(input.sources.values(), (source, index) => {
    const load = loadQueryFor(source.sourceId, input.queries);
    const imported = connectorRegistry.get(source.connectorId)?.materialization === "client-import";
    const ownCounts = imported ? input.importedCounts?.get(source.sourceId) : undefined;
    const read = imported ? input.importedReads?.get(source.sourceId) : undefined;
    return {
      sourceId: source.sourceId,
      name: source.sourceName,
      type: isLiveConnector(source.connectorId) ? "Live" : "Imported",
      tone: datasetTone(index),
      nodeCount: input.nodeCounts.get(source.sourceId) ?? 0,
      linkCount: input.linkCounts.get(source.sourceId) ?? 0,
      loadQueryId: load?.id ?? null,
      loadEnabled: load ? load.enabled !== false : true,
      // An imported Dataset's id doubles as its source id (`importedConnector/identity.ts`).
      datasetId: imported ? source.sourceId : null,
      ...(ownCounts ? { ownCounts } : {}),
      ...(read ? { readWith: read.readWith, fileNames: read.fileNames } : {}),
      ...(read?.openedFrom ? { openedFrom: read.openedFrom } : {}),
    };
  });

/** A row in the drawer, with the rows of the files opened from its file nodes under it. */
export interface DatasetRowGroup {
  row: DatasetRowModel;
  opened: DatasetRowModel[];
}

/**
 * The drawer's rows as it lists them (065): a file opened from a folder's file node is listed under the
 * folder's row, not as a row of its own, in the order it was opened. One whose folder is not in the
 * Scene keeps a row of its own.
 */
export const nestOpenedRows = (rows: readonly DatasetRowModel[]): DatasetRowGroup[] => {
  const groups = new Map<string, DatasetRowGroup>();
  for (const row of rows) if (!row.openedFrom) groups.set(row.sourceId, { row, opened: [] });
  for (const row of rows) {
    if (!row.openedFrom) continue;
    const folder = groups.get(row.openedFrom.datasetId);
    if (folder) folder.opened.push(row);
    else groups.set(row.sourceId, { row, opened: [] });
  }
  // In arrival order, each group where its own row arrived.
  return rows.flatMap((row) => groups.get(row.sourceId) ?? []);
};

/**
 * A row's line under its name. An imported Dataset says what read it, and counts its own files and
 * nodes, shown or hidden: "Read with Graphify · 2 files · 71 nodes". A Live one counts its nodes in
 * the Scene: "Live · 6 nodes".
 */
export const rowMetaLabel = (row: DatasetRowModel): string =>
  row.ownCounts
    ? fillPlural(DATASETS_COPY.importedRowMeta, row.ownCounts.nodes, {
        read: readLabel(row.readWith ?? null),
        files: fillPlural(DATASETS_COPY.fileCount, row.ownCounts.files),
      })
    : fillPlural(DATASETS_COPY.rowMeta, row.nodeCount, { type: row.type });

/**
 * What read a Dataset's files, in a few words: "Read with Graphify", that they were read as the
 * data suggests, or that the mapping that read them was deleted since (#196).
 */
export const readLabel = (readWith: DatasetReadWith | null): string => {
  if (!readWith) return DATASETS_COPY.readInferred;
  return readWith.gone ? DATASETS_COPY.readWithGoneRow : fillMessage(DATASETS_COPY.readWithRow, { name: readWith.name });
};

const fileList = new Intl.ListFormat("en", { type: "conjunction" });

/** A Dataset's files by name, as a sentence lists them: "a.json and b.json". */
export const fileNamesLabel = (fileNames: readonly string[]): string => fileList.format(fileNames);

/** Each imported Dataset's own counts, from its files and the stats of its last read. */
export const importedDatasetCounts = (
  datasets: ReadonlyMap<string, Pick<ImportedDataset, "files" | "stats">>,
): Map<string, DatasetCounts> =>
  new Map(
    Array.from(datasets, ([datasetId, dataset]) => [
      datasetId,
      { files: dataset.files.length, nodes: dataset.stats.nodeCount, links: dataset.stats.linkCount },
    ]),
  );

/**
 * How each imported Dataset's files were read: the files by name, and the Ready mapping that read
 * them as it stands now (`readWithNow`: by the name it has now, or `gone` once one of Your mappings
 * was deleted, #196), or `null` when their Mapping was inferred; and where a folder's file opened
 * under its node was opened from (065).
 */
export const importedDatasetReads = (
  datasets: ReadonlyMap<string, Pick<ImportedDataset, "readWith" | "files" | "openedFrom">>,
  /** Your mappings, newest first. */
  saved: readonly ReadyMapping[],
): Map<string, DatasetRead> =>
  new Map(
    Array.from(datasets, ([datasetId, dataset]) => [
      datasetId,
      {
        readWith: readWithNow(dataset.readWith, saved),
        fileNames: dataset.files.map((file) => file.name),
        ...(dataset.openedFrom ? { openedFrom: dataset.openedFrom } : {}),
      },
    ]),
  );

/**
 * How many distinct items each source holds in the Scene, from the graph store's per-source
 * index. The index keys a source's items per query (`${sourceId}:${queryId}`, see
 * `sceneDataSourceStore`), so a source's count is the union of its buckets.
 */
export const sceneCountsBySource = (
  sourceIds: Iterable<string>,
  index: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const sourceId of sourceIds) {
    const items = new Set<string>();
    for (const [key, bucket] of index) {
      if (key !== sourceId && !key.startsWith(`${sourceId}:`)) continue;
      for (const item of bucket) items.add(item);
    }
    counts.set(sourceId, items.size);
  }
  return counts;
};

/**
 * The drawer's rows, live: recomputed when a source, a query, the Scene's index or an imported
 * Dataset (a stack, a correction) changes.
 */
export const useDatasetRows = (): DatasetRowModel[] => {
  const sources = useSceneDataSourceStore((state) => state.attachedSources);
  const queries = useNamedQueryStore((state) => state.queries);
  const nodeIndex = useGraphStore((state) => state.sourceIndex);
  const linkIndex = useGraphStore((state) => state.edgeSourceIndex);
  const datasets = useImportedDatasetStore((state) => state.datasets);
  const saved = useSavedMappingsStore((state) => state.saved);
  return useMemo(
    () =>
      datasetRows({
        sources,
        queries,
        nodeCounts: sceneCountsBySource(sources.keys(), nodeIndex),
        linkCounts: sceneCountsBySource(sources.keys(), linkIndex),
        importedCounts: importedDatasetCounts(datasets),
        importedReads: importedDatasetReads(datasets, saved),
      }),
    [sources, queries, nodeIndex, linkIndex, datasets, saved],
  );
};
