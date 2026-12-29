import {
  canJoinGraphFiles,
  compactGraphFromProofMap,
  LEAN_READY_MAPPING,
  NdjsonParseError,
  NodeLinkParseError,
  OBSIDIAN_READY_MAPPING,
  type GraphFile,
  type GraphFilesRead,
  type Mapping,
  type NodeLinkParseResult,
  type ReadyMapping,
} from "@semantra/core";
import { toast } from "sonner";

import { importedCommandRows } from "./importedConnector/commandRows";
import {
  buildImportedDataset,
  buildProofMapDataset,
  containmentChildren,
  expandAlongRelation,
  IMPORTED_DATASET_PROPERTY,
  isProofMapFileName,
  linkCountOf,
  neighbourhood,
  neighbourIds,
  resolveNodeRef,
  searchNodes,
  shortestPath,
  topLevelOf,
  withinPayload,
  withMemberCounts,
  type ImportedDataset,
  type OpenedFrom,
} from "./importedConnector/datasetGraph";
import {
  allImportedDatasets,
  getImportedDataset,
  openedFileOf,
  useImportedDatasetStore,
} from "./importedConnector/datasetStore";
import { ImportedFileError } from "./importedConnector/errors";
import { openFileAt, type FileNodeAt } from "./importedConnector/fileNodes";
import {
  fileStem,
  importedDatasetId,
  isImportedDatasetId,
  openedDatasetId,
  parseImportedSceneId,
} from "./importedConnector/identity";
import { matchPayload, resolveImportedMatchTerms } from "./importedConnector/matchTerms";
import { datasetMeaning, meaningRevision, prewarmMeaning, scoreByMeaning, storesMeaning } from "./importedConnector/meaning";
import { isMeaningPending, useMeaningPendingStore } from "./importedConnector/meaningPending";
import { importedNodeActions } from "./importedConnector/nodeActions";
import { rankSourceOf } from "./importedConnector/rankSource";
import { readRunner } from "./importedConnector/readRunner";
import {
  declaredBlueprintOf,
  readJson,
  readsEachOnItsOwn,
  readTasks,
  type FileText,
  type ReadWith,
  type SizedGraphFile,
} from "./importedConnector/readTasks";
import { allReadyMappings, fillMissingSummary, readyMappingOf } from "./importedConnector/savedMappings";
import { pathEndingText } from "./pathEnding";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { CommandCandidate, QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { structuralCandidate } from "@/entities/query/command/text/structuralCandidate";
import { partitionPayloadIds } from "@/entities/query/lib/connectorSceneAdapter";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import type {
  ConnectorCapability,
  ConnectorDefinition,
  ConnectorFileImport,
  ConnectorMeaningWatch,
  ConnectorNodeRuntimeContext,
  FileImportOptions,
  ImportedSourceDescriptor,
  NodeContextAction,
  NodeContextActionContext,
  NodeFold,
  SourceSceneEntry,
  SourceTarget,
  RankSource,
} from "@/entities/query/model/connector";
import { LOAD_FROM_SOURCE } from "@/entities/query/model/connector";
import { sceneEntryForReadyMapping, TOP_LEVEL_ABOVE_NODES } from "@/entities/query/model/connectorEntries";
import { all, derive, filter } from "@/entities/query/model/derivedQuery";
import {
  LOOKUP_LIMIT_DEFAULT,
  type MatchTermResolution,
  type NumericMatchOp,
  type RemoteOperation,
  type RemoteQueryPlan,
  type RemoteQueryResult,
  type ResolvedEntity,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { errorMessage } from "@/shared/lib/errors";

export { ImportedFileError };

const SEARCH_RESULT_LIMIT = 6;

/**
 * The most nodes a Dataset is drawn whole with (one `load` of everything). Any size can be dropped
 * (#268): a bigger one opens on its top level, and find, expand and a path bring what is asked for.
 */
export const LOAD_WHOLE_MAX_NODES = 100_000;

const formatCount = (count: number): string => count.toLocaleString("en-US");

/** Runs one of core's reads; its errors, already written for people, become {@link ImportedFileError}. */
const reading = <T>(read: () => T): T => {
  try {
    return read();
  } catch (error) {
    if (error instanceof NodeLinkParseError) throw new ImportedFileError(error.message);
    throw error;
  }
};

/** {@link reading} for a read on the read Worker (`readRunner.ts`). */
const readingOffThread = async <T>(read: Promise<T>): Promise<T> => {
  try {
    return await read;
  } catch (error) {
    if (error instanceof NodeLinkParseError) throw new ImportedFileError(error.message);
    throw error;
  }
};

/**
 * A read the Scene can show: some nodes. Any number of them (#268): what is drawn is what a query
 * asks for. Throws {@link ImportedFileError}.
 */
const showable = (parsed: NodeLinkParseResult, files: readonly GraphFile[]): NodeLinkParseResult => {
  // A file that declares a Blueprint (classes and properties only) is an empty Dataset of that Blueprint (161).
  if (parsed.payload.nodes.length === 0 && !declaredBlueprintOf(files)) {
    throw new ImportedFileError("This graph has no nodes to show.");
  }
  return parsed;
};

const fileNames = (files: readonly { name: string }[]): string => files.map((file) => file.name).join(", ");

/** Whether a Dataset was read from exactly these files with this Mapping, not read again since. */
const readAsImported = (dataset: ImportedDataset, files: readonly GraphFile[], mapping: Mapping): boolean =>
  dataset.files.length === files.length && JSON.stringify(dataset.fileMapping) === JSON.stringify(mapping);

/**
 * How an import reads its files: as a drop anywhere is read, with the first ready mapping that
 * fits (the person's own, then the available Connectors'), or with the one the person chose
 * (#195), which must still be here. Throws {@link ImportedFileError}.
 */
const readWithOf = (options: FileImportOptions | undefined): ReadWith => {
  const readyMappings = allReadyMappings();
  if (!options?.readWith) return { readyMappings };
  const chosen = readyMappingOf(options.readWith);
  if (!chosen) throw new ImportedFileError("The mapping chosen to read these files is no longer here.");
  return { readyMappings, chosen };
};

/**
 * Work out how to read files (the ready mapping chosen, a ready mapping whose shape they fit, else
 * their inferred Mapping, #141), read them into one graph and register it as a session dataset,
 * keeping the files in the Mapping's order, the Mapping, and which ready mapping read them.
 * Throws {@link ImportedFileError}.
 */
const register = (
  files: readonly FileText[],
  dropped: readonly GraphFile[],
  options?: FileImportOptions,
): ImportedSourceDescriptor => {
  const how = readWithOf(options);
  return registerRead(
    files,
    reading(() => readTasks.readGraphFiles({ files: [...dropped], ...how })),
    how.chosen,
    options?.openedFrom,
  );
};

/**
 * Files dropped to be read with a chosen ready mapping are a Dataset here already, with files
 * stacked on it since that the chosen mapping cannot read. Said of the files that were dropped.
 */
const alreadyDataset = (dropped: number, dataset: ImportedDataset, chosen: ReadyMapping): string =>
  `${dropped === 1 ? "It is" : "They are"} already the Dataset “${dataset.name}”, and ${chosen.name} cannot read the files stacked on it since.`;

/** The file a Mapping reads links from (a liaison graph, not its metadata), else its first. */
const graphFileIndex = (mapping: Mapping): number =>
  mapping.kinds.flatMap((kind) => kind.collections).find((collection) => collection.links !== undefined)?.file ?? 0;

/**
 * Files of a folder opened together (a liaison graph and its metadata) hang under the node of the graph
 * file, the one the importer reads links from, whichever of them was clicked (065): its path is
 * `openedFrom.path` and the bridges' source, and the others are read `with` it, by path. The files come
 * back in that order too, so either click gives the same Dataset id. `dropped` are in the order of
 * `[path, ...with]`; one file, or a graph file not told apart by name, stays as it was.
 */
const tiedToGraphFile = (
  openedFrom: OpenedFrom,
  dropped: readonly FileText[],
  read: GraphFilesRead,
): { openedFrom: OpenedFrom; files: readonly FileText[] } => {
  const paths = [openedFrom.path, ...(openedFrom.with ?? [])];
  const graphName = read.files[graphFileIndex(read.mapping)]?.name;
  const graph = dropped.findIndex((file) => file.name === graphName);
  if (paths.length < 2 || paths.length !== dropped.length || graph < 0) return { openedFrom, files: dropped };
  const others = paths
    .map((_, index) => index)
    .filter((index) => index !== graph)
    .sort((a, b) => (paths[a] < paths[b] ? -1 : 1));
  return {
    openedFrom: { ...openedFrom, path: paths[graph], with: others.map((index) => paths[index]) },
    files: [graph, ...others].map((index) => dropped[index]),
  };
};

/**
 * Register files already read (here, or on the read Worker) as a session dataset. `chosen`: the
 * ready mapping the person chose to read them with (#195), which read them. `openedFrom`: they are a
 * folder's file opened under its file node (065), a Dataset of their own tied to it.
 */
const registerRead = (
  dropped: readonly FileText[],
  read: GraphFilesRead,
  chosen?: ReadyMapping,
  openedAt?: OpenedFrom,
): ImportedSourceDescriptor => {
  const { mapping: fileMapping, files: graphFiles, readWith } = read;
  const { openedFrom, files } = openedAt ? tiedToGraphFile(openedAt, dropped, read) : { openedFrom: undefined, files: dropped };
  const parsed = showable(read.result, read.files);
  // A mapping saved before summaries were kept gets this drop's Blueprint, in summary (#193).
  if (readWith) void fillMissingSummary(readWith.id, parsed.blueprint);
  const [first] = files;
  // One file keeps its own name (or the one it is given, a bundled sample's); files read together
  // take the name they give the model. The id always comes from the file names, never this name.
  const name =
    files.length === 1 ? (first.datasetName ?? fileStem(first.name)) : (parsed.name ?? fileStem(first.name));
  const idName = files.length === 1 ? first.name : name;
  const text = files.map((file) => file.text).join("\u0000");
  const id = openedFrom ? openedDatasetId(idName, text, openedFrom) : importedDatasetId(idName, text);
  // The same files were imported before. If that Dataset has been read again since, with files
  // stacked onto it or its Mapping corrected (identity.ts), it stays as it is; otherwise a fresh
  // read replaces it, which changes nothing but the objects.
  const existing = getImportedDataset(id);
  if (existing && !readAsImported(existing, graphFiles, fileMapping)) {
    // A drop anywhere lands on the Dataset as it is, and so does a drop on the entry that read it.
    if (!chosen || existing.readWith?.id === chosen.id) return describeDataset(existing);
    // The person chose what to read these files with, and they are a Dataset already, read
    // another way. It is read again in place with the chosen mapping, by the caller, which
    // re-runs its queries (`readAgainWith`). Checked here first, where nothing is opened yet:
    // files stacked on the Dataset since are read with it too, and it may not read them.
    if (existing.files.length !== graphFiles.length) {
      try {
        readTasks.readGraphFiles({ files: existing.files, readyMappings: [], chosen });
      } catch {
        throw new ImportedFileError(alreadyDataset(files.length, existing, chosen));
      }
    }
    return { ...describeDataset(existing), readAgainWith: chosen.id };
  }
  const dataset = buildImportedDataset({
    id,
    name,
    fileName: fileNames(graphFiles),
    parsed,
    files: graphFiles,
    fileMapping,
    readWith,
    ...(openedFrom ? { openedFrom } : {}),
  });
  useImportedDatasetStore.getState().add(dataset);
  // A Dataset that stores meaning starts loading its search model now, so Similar is ready sooner.
  prewarmMeaning(dataset);
  return describeDataset(dataset);
};

/**
 * An imported Dataset read again, in place: `files` read with `mapping` into a new graph under
 * the Dataset's own id and name (identity.ts says why the id stays), and under the file node it was
 * opened from when it was (065), still saying which ready mapping it was read with unless
 * `readWith` says otherwise, and that it was read fresh by choice only when `readFresh` says so.
 * Read on the read Worker, so the page keeps answering while a big model is read again (a Mapping
 * correction on a 6k-part CAD assembly). Stores nothing; the caller replaces the Dataset and re-runs its queries. Rejects
 * with {@link ImportedFileError}.
 */
export const readImportedDatasetAgainOffThread = async (
  dataset: ImportedDataset,
  files: readonly GraphFile[],
  mapping: Mapping,
  readWith: ImportedDataset["readWith"] = dataset.readWith,
  readFresh = false,
): Promise<ImportedDataset> => {
  // The files being read say it: a restore reads them under a shell of the Dataset, which has none.
  if (files.some((file) => isProofMapFileName(file.name))) throw new ImportedFileError(PROOF_MAP_AS_IT_IS);
  return buildImportedDataset({
    id: dataset.id,
    name: dataset.name,
    fileName: fileNames(files),
    parsed: showable(await readingOffThread(readRunner.run("applyMapping", { mapping, files: [...files] })), files),
    files,
    fileMapping: mapping,
    readWith,
    readFresh,
    ...(dataset.openedFrom ? { openedFrom: dataset.openedFrom } : {}),
  });
};

/** Why a proof map is never read again with a Mapping, nor has files stacked on it. */
const PROOF_MAP_AS_IT_IS = "A Lean proof map is read as the exporter wrote it: it can't be read with a mapping or have files stacked on it.";

/** How much of each end of a proof map names it: with its size, enough to tell two exports apart (its `meta` line has the commit and time). */
const FINGERPRINT_BYTES = 64 * 1024;

/** Bytes as a string, one character per byte, for the content hash. */
const byteText = (bytes: Uint8Array): string => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return text;
};

/** What a proof map's Dataset id hashes: its size and both ends, so a 200 MB file is never read whole for its id. */
const fingerprintOf = (size: number, head: Uint8Array, tail: Uint8Array): string =>
  `${size}\u0000${byteText(head)}\u0000${byteText(tail)}`;

/** A proof map's id, from its File. */
const proofMapIdOf = async (name: string, blob: Blob) => {
  const head = new Uint8Array(await blob.slice(0, FINGERPRINT_BYTES).arrayBuffer());
  const tail = new Uint8Array(await blob.slice(Math.max(0, blob.size - FINGERPRINT_BYTES)).arrayBuffer());
  return importedDatasetId(name, fingerprintOf(blob.size, head, tail));
};

/**
 * A Lean proof map (NDJSON) registered as a session Dataset (#268), over the compact index `graph`
 * made from its File. The same File again lands on the Dataset already here.
 */
const registerProofMap = (
  file: FileText & { datasetName?: string },
  blob: Blob,
  id: ImportedDataset["id"],
  graph: Parameters<typeof buildProofMapDataset>[0]["graph"],
  options?: FileImportOptions,
): ImportedSourceDescriptor => {
  if (graph.nodeCount === 0) throw new ImportedFileError("This proof map has no nodes to show.");
  const sized: SizedGraphFile = { name: file.name, json: null, bytes: file.bytes ?? blob.size, blob };
  const dataset = buildProofMapDataset({
    id,
    name: file.datasetName ?? fileStem(file.name),
    file: sized,
    graph,
    withLean: options?.readWith === LEAN_READY_MAPPING.id,
  });
  useImportedDatasetStore.getState().add(dataset);
  return describeDataset(dataset);
};

/** A proof map is read as it is: never with a ready mapping, never opened under a folder's file node. */
const proofMapFile = (file: FileText, options?: FileImportOptions): Blob => {
  // The Lean entry's own drop (#269) is the one choice a proof map is read with: its Ready mapping is what reads it.
  if (options?.readWith && options.readWith !== LEAN_READY_MAPPING.id) throw new ImportedFileError(PROOF_MAP_AS_IT_IS);
  return file.blob ?? new Blob([file.text]);
};

/** A proof map read on this thread, from its text: tests and small files. */
const importProofMap = (file: FileText & { datasetName?: string }, options?: FileImportOptions): ImportedSourceDescriptor => {
  proofMapFile(file, options);
  if (file.url && !file.blob) throw new ImportedFileError("A proof map from a link is fetched and read off the page: it can't be read here.");
  const bytes = new TextEncoder().encode(file.text);
  const id = importedDatasetId(
    file.name,
    fingerprintOf(bytes.length, bytes.subarray(0, FINGERPRINT_BYTES), bytes.subarray(Math.max(0, bytes.length - FINGERPRINT_BYTES))),
  );
  const existing = getImportedDataset(id);
  if (existing) return describeDataset(existing);
  let graph;
  try {
    graph = compactGraphFromProofMap([bytes]);
  } catch (error) {
    if (error instanceof NdjsonParseError) throw new ImportedFileError(`This file can't be read as a proof map: ${error.message}`);
    throw error;
  }
  return registerProofMap(file, new Blob([bytes]), id, graph, options);
};

/** A proof map indexed on the read Worker, a slice of its File at a time: the page never holds it as text. */
const importProofMapOffThread = async (
  file: FileText & { datasetName?: string },
  options?: FileImportOptions,
): Promise<ImportedSourceDescriptor> => {
  if (file.url && !file.blob) {
    proofMapFile(file, options);
    // A link (#272): fetched, unpacked and indexed as it streams in; its unpacked bytes come back as a Blob,
    // so it gets the id the same file dropped would, and its doc strings are read back as from a File.
    const { graph, blob } = await readingOffThread(readRunner.run("indexProofMapUrl", { url: file.url }));
    const id = await proofMapIdOf(file.name, blob);
    const existing = getImportedDataset(id);
    if (existing) return describeDataset(existing);
    return registerProofMap({ ...file, bytes: blob.size }, blob, id, graph, options);
  }
  const blob = proofMapFile(file, options);
  const id = await proofMapIdOf(file.name, blob);
  const existing = getImportedDataset(id);
  if (existing) return describeDataset(existing);
  const graph = await readingOffThread(readRunner.run("indexProofMap", { file: blob }));
  return registerProofMap(file, blob, id, graph, options);
};

/** Parse and register one file as a session dataset. Throws {@link ImportedFileError}. */
const importFile = (file: FileText, options?: FileImportOptions): ImportedSourceDescriptor =>
  isProofMapFileName(file.name) ? importProofMap(file, options) : register([file], [readJson(file)], options);

/** {@link importFile}, parsing and reading on the read Worker. */
const importFileOffThread = async (file: FileText, options?: FileImportOptions): Promise<ImportedSourceDescriptor> => {
  if (isProofMapFileName(file.name)) return importProofMapOffThread(file, options);
  const how = readWithOf(options);
  const read = await readingOffThread(readRunner.run("readDropped", { files: [file], ...how, together: false }));
  return registerRead([file], read!, how.chosen, options?.openedFrom);
};

/**
 * Files that describe one model (a liaison graph and its metadata, joined on the part index)
 * become one dataset; `null` when they don't, so each is imported on its own. With a ready
 * mapping chosen (#195), that mapping says whether they are one model: one that reads several
 * files reads them together or throws, and one that reads a single file reads each on its own.
 */
const importTogether = (files: readonly FileText[], options?: FileImportOptions): ImportedSourceDescriptor | null => {
  // A proof map is one Dataset on its own, whatever is dropped with it.
  if (files.some((file) => isProofMapFileName(file.name))) return null;
  const { chosen } = readWithOf(options);
  const graphFiles = files.map(readJson);
  const together = chosen ? !readsEachOnItsOwn(chosen) : canJoinGraphFiles(graphFiles);
  return together ? register(files, graphFiles, options) : null;
};

/** {@link importTogether}, parsing and reading on the read Worker. */
const importTogetherOffThread = async (
  files: readonly FileText[],
  options?: FileImportOptions,
): Promise<ImportedSourceDescriptor | null> => {
  if (files.some((file) => isProofMapFileName(file.name))) return null;
  const how = readWithOf(options);
  const read = await readingOffThread(readRunner.run("readDropped", { files: [...files], ...how, together: true }));
  return read ? registerRead(files, read, how.chosen, options?.openedFrom) : null;
};

const describeDataset = (dataset: ImportedDataset): ImportedSourceDescriptor => ({
  sourceId: dataset.id,
  sourceName: dataset.name,
  kindLabel: dataset.kindLabel,
  nodeCount: dataset.stats.nodeCount,
  linkCount: dataset.stats.linkCount,
});

// One descriptor list per store snapshot, so `listSources` is referentially stable.
const listCache = new WeakMap<ReadonlyMap<string, ImportedDataset>, readonly ImportedSourceDescriptor[]>();
const listImportedSources = (): readonly ImportedSourceDescriptor[] => {
  const datasets = useImportedDatasetStore.getState().datasets;
  let list = listCache.get(datasets);
  if (!list) {
    list = Array.from(datasets.values(), describeDataset);
    listCache.set(datasets, list);
  }
  return list;
};

const subscribeToImports = (listener: () => void): (() => void) =>
  useImportedDatasetStore.subscribe((state, previous) => {
    if (state.datasets !== previous.datasets) listener();
  });

/**
 * Where a node is, when it is a file of a folder's Dataset that Expand opens as its own (065): a
 * `file` node of a Dataset read as a vault, whose extension this connector imports. Null for any other.
 */
const openableFileAt = (node: BrainNodeAttributes, extensions: readonly string[]): FileNodeAt | null => {
  if (node.type !== "file") return null;
  const extension = node.properties?.extension;
  if (typeof extension !== "string" || !extensions.includes(`.${extension}`)) return null;
  const at = parseImportedSceneId(node.id);
  if (!at || getImportedDataset(at.datasetId)?.readWith?.id !== OBSIDIAN_READY_MAPPING.id) return null;
  return { datasetId: at.datasetId, path: at.rawId };
};

const requireDataset = (sourceId: string): ImportedDataset => {
  const dataset = getImportedDataset(sourceId);
  if (!dataset) {
    throw new ImportedFileError("This imported file is no longer loaded. Import it again to explore it.");
  }
  return dataset;
};

/** A plan entity as a scene node id: its id when it names a node, else a label search. */
const resolveEntityNode = (dataset: ImportedDataset, entity: ResolvedEntity): string => {
  const byId = entity.id ? resolveNodeRef(dataset, entity.id) : null;
  const nodeId = byId ?? searchNodes(dataset, entity.label, 1)[0]?.id;
  if (!nodeId) throw new ImportedFileError(`"${entity.label}" is not in ${dataset.name}.`);
  return String(nodeId);
};

const toResolvedEntity = (dataset: ImportedDataset, node: { id?: string | null; label?: string | null; type?: string | null }): ResolvedEntity => ({
  id: String(node.id),
  label: node.label ?? String(node.id),
  description: node.type ? `${node.type} in ${dataset.name}` : `in ${dataset.name}`,
});

/**
 * Plan-vocabulary entity search; an exact id comes first. With a bound source, only its Dataset is
 * searched (#262), so a pick from one file is never handed to another file's path.
 */
const resolveImportedEntities = (query: string, sourceId?: string): ResolvedEntity[] => {
  const needle = query.trim();
  if (!needle) return [];
  const hits: ResolvedEntity[] = [];
  const bound = sourceId ? getImportedDataset(sourceId) : undefined;
  for (const dataset of bound ? [bound] : allImportedDatasets()) {
    const exact = resolveNodeRef(dataset, needle);
    const exactNode = exact ? dataset.index.nodes.get(exact) : undefined;
    if (exactNode) hits.unshift(toResolvedEntity(dataset, exactNode));
    for (const node of searchNodes(dataset, needle, SEARCH_RESULT_LIMIT)) {
      if (node.id !== exact) hits.push(toResolvedEntity(dataset, node));
    }
  }
  return hits.slice(0, SEARCH_RESULT_LIMIT);
};

class ImportedConnector implements ConnectorDefinition {
  readonly id = "imported" as const;
  // The code connector's own label, for the few places that name one. It is no Connector a person
  // adds (#191): the Connectors that read files are entries over it (`model/connectorEntries.ts`).
  readonly label = "Graph file";
  readonly materialization = "client-import" as const;
  readonly defaultSceneEntry = "loadAll" as const;
  readonly capabilities = new Set([
    "load",
    "search",
    "expand",
    "path",
    // Only a Dataset whose file stores meaning offers it ({@link storesMeaning}).
    "semantic",
  ] as const) as ReadonlySet<ConnectorCapability>;
  readonly card = {
    iconKey: "imported",
    typeLabel: "Graph file",
    statusLabel: () => ({ label: "This session only", badge: "secondary" }),
  };

  /**
   * Meaning that arrives later: the vault's vectors are made after it is read (the host's pass), and a
   * sink must score them when they come. The dataset store holds the vectors, the pending store says
   * a pass is making them.
   */
  readonly meaningWatch: ConnectorMeaningWatch = {
    revision: (sourceId) => {
      const dataset = getImportedDataset(sourceId);
      return dataset ? meaningRevision(dataset) : 0;
    },
    pending: (sourceId) => isMeaningPending(sourceId),
    subscribe: (listener) => {
      const stops = [useImportedDatasetStore.subscribe(listener), useMeaningPendingStore.subscribe(listener)];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };

  readonly fileImport = {
    extensions: [".json", ".rdf", ".owl", ".ttl"] as const,
    // A Lean proof map (#268): any size, indexed a slice at a time, never read as one string.
    streamed: [".ndjson"] as const,
    maxBytes: undefined as number | undefined,
    importFile,
    importTogether,
    importFileOffThread,
    importTogetherOffThread,
    listSources: listImportedSources,
    subscribe: subscribeToImports,
    remove: (sourceId: string) => useImportedDatasetStore.getState().remove(sourceId),
  } satisfies ConnectorFileImport;

  /**
   * "Expanded" means every neighbour the file has for this node is already in the
   * scene; otherwise the node menu offers "Load from source", which mints a durable
   * depth-1 lookup through the single lever. On a file of a folder's Dataset that this connector
   * reads, it means the file is opened as its own Dataset under it and that Dataset is in the Scene
   * (065); until then the menu offers "Expand", which opens it through the registered opener
   * (`fileNodes.ts`), or brings back one still in the session without reading it again.
   */
  readonly nodeExpand = {
    isExpanded: (node: BrainNodeAttributes, ctx?: ConnectorNodeRuntimeContext): boolean => {
      const file = openableFileAt(node, this.fileImport.extensions);
      if (file) {
        const opened = openedFileOf(file.datasetId, file.path);
        return opened !== undefined && useSceneDataSourceStore.getState().attachedSources.has(opened.id);
      }
      const dataset = getImportedDataset(String(node.properties?.[IMPORTED_DATASET_PROPERTY] ?? ""));
      if (!dataset) return true;
      const graph = ctx?.brain?.graph ?? useGraphStore.getState().brain.graph;
      return neighbourIds(dataset, node.id).every((neighborId) => graph.hasNode(neighborId));
    },
    expand: (ctx: NodeContextActionContext): void => {
      const graph = useGraphStore.getState().brain.graph;
      const node = graph.hasNode(ctx.nodeId) ? (graph.getNodeAttributes(ctx.nodeId) as BrainNodeAttributes) : undefined;
      const file = node ? openableFileAt(node, this.fileImport.extensions) : null;
      if (!file) {
        void this.expandNode(ctx);
        return;
      }
      const opened = openedFileOf(file.datasetId, file.path);
      if (!opened) void openFileAt(file);
      else if (!useSceneDataSourceStore.getState().attachedSources.has(opened.id)) void this.bringBack(opened);
    },
    labelFor: (node: BrainNodeAttributes): string =>
      openableFileAt(node, this.fileImport.extensions) ? "Expand" : LOAD_FROM_SOURCE,
    // Collapse on a file opened in the Scene folds its whole graph, bridges too (their stamp is the
    // opened Dataset's), and keeps it loaded (067).
    foldOf: (node: BrainNodeAttributes): NodeFold | null => {
      const file = openableFileAt(node, this.fileImport.extensions);
      const opened = file ? openedFileOf(file.datasetId, file.path) : undefined;
      if (!opened || !useSceneDataSourceStore.getState().attachedSources.has(opened.id)) return null;
      return {
        nodeIds: [...opened.index.nodes.keys()],
        members: derive(all(), [filter(IMPORTED_DATASET_PROPERTY, "=", opened.id)]),
      };
    },
  };

  /** Tools a Connector that reads through this one adds to its nodes (`registerImportedNodeAction`). */
  get nodeContextActions(): readonly NodeContextAction[] {
    return importedNodeActions();
  }

  isSourceAvailable(sourceId: string): boolean {
    return getImportedDataset(sourceId) !== undefined;
  }

  /**
   * How a Dataset enters the Scene (#263): drawn whole when it is small, or when the entry that read
   * it says so (a vault, GitHub); on the top of its hierarchy when it is big, or when its entry says
   * so (Lean). An opened file draws whole: it hangs under its file node by bridges to every root.
   */
  sceneEntryFor(sourceId: string): SourceSceneEntry {
    const dataset = getImportedDataset(sourceId);
    if (!dataset || dataset.openedFrom) return { kind: "loadAll" };
    const ruled = sceneEntryForReadyMapping(dataset.readWith?.id);
    const big = dataset.index.compact.nodeCount > TOP_LEVEL_ABOVE_NODES;
    // A small JSON graph read with Lean (such as the bundled Map of math) draws whole; a streamed
    // `.ndjson` proof map always opens on its top level (#269, #273).
    const smallLeanMap =
      dataset.readWith?.id === LEAN_READY_MAPPING.id &&
      !big &&
      !dataset.files.some((file) => isProofMapFileName(file.name));
    if (ruled === "whole" || smallLeanMap || (ruled === undefined && !big)) return { kind: "loadAll" };
    return { kind: "topLevel", within: topLevelOf(dataset) };
  }

  /** An opened file restores after its folder (065): its bridges land only on a file node in the brain. */
  restoresAfter(sourceId: string): readonly string[] {
    const openedFrom = getImportedDataset(sourceId)?.openedFrom;
    return openedFrom ? [openedFrom.datasetId] : [];
  }

  storesMeaning(sourceId: string): boolean {
    const dataset = getImportedDataset(sourceId);
    return dataset !== undefined && storesMeaning(dataset);
  }

  /** Similar, for a Dataset whose file carries vectors: the search embedded here, scored against each node's. */
  async semanticSearch(input: {
    target: SourceTarget;
    queryText: string;
    limit: number;
    nodeIds?: string[];
    signal?: AbortSignal;
  }): Promise<{ matches: { nodeId: string; score: number }[] }> {
    const dataset = getImportedDataset(input.target.sourceId);
    const meaning = dataset ? datasetMeaning(dataset) : null;
    if (!meaning) return { matches: [] };
    const matches = await scoreByMeaning(meaning, input.queryText, {
      limit: input.limit,
      ...(input.nodeIds ? { nodeIds: input.nodeIds } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    return { matches };
  }

  ownsNode(node: BrainNodeAttributes): boolean {
    return isImportedDatasetId(node.properties?.[IMPORTED_DATASET_PROPERTY]);
  }

  supportsRemoteOperation(operation: RemoteOperation["kind"]): boolean {
    return (
      operation === "load" ||
      operation === "lookup" ||
      operation === "expand" ||
      operation === "path" ||
      operation === "match"
    );
  }

  resolveEntities = async ({ query, sourceId }: { query: string; signal?: AbortSignal; sourceId?: string }): Promise<ResolvedEntity[]> =>
    resolveImportedEntities(query, sourceId);

  rankSource = (sourceId: string): RankSource | null => {
    const dataset = getImportedDataset(sourceId);
    return dataset ? rankSourceOf(dataset, dataset.readWith ? readyMappingOf(dataset.readWith.id)?.importance : undefined) : null;
  };

  resolveMatchTerms = async (input: {
    type: string;
    filters: ReadonlyArray<{ field: string; value: string; op?: NumericMatchOp }>;
    signal?: AbortSignal;
  }): Promise<MatchTermResolution> => resolveImportedMatchTerms(allImportedDatasets(), input);

  /**
   * Rows bound to each attached imported file (find by name, path, community match), so
   * the grammar reaches the file even while another source is the active one.
   */
  suggestCommands(input: string, ctx?: QueryTextContext): CommandCandidate[] {
    const rows: CommandCandidate[] = [];
    for (const source of ctx?.dataSources ?? []) {
      if (!source.attached || source.connectorId !== this.id) continue;
      const dataset = getImportedDataset(source.sourceId);
      if (!dataset) continue;
      const host = { connector: this, connectorId: this.id, sourceId: source.sourceId, sourceName: source.sourceName };
      rows.push(...importedCommandRows(input, host, dataset));
    }
    return rows;
  }

  /** Label search in the host's dataset: each hit brings that node into the scene. */
  searchEntities = async ({
    query,
    source,
  }: {
    query: string;
    signal: AbortSignal;
    source?: { sourceId: string; sourceName: string };
  }): Promise<CommandCandidate[]> => {
    const dataset = source ? getImportedDataset(source.sourceId) : undefined;
    if (!source || !dataset || query.trim().length < 2) return [];
    return searchNodes(dataset, query, SEARCH_RESULT_LIMIT).map((node) => {
      const entity = toResolvedEntity(dataset, node);
      const plan: RemoteQueryPlan = {
        kind: "remote",
        connectorId: this.id,
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        operation: { kind: "lookup", entity, depth: 0, direction: "both", limit: LOOKUP_LIMIT_DEFAULT },
      };
      const command: QueryCommand = {
        family: "remote",
        proposal: proposalForPlan(plan, `Bring ${entity.label} into the Scene from ${source.sourceName}.`),
      };
      return structuralCandidate({
        sourceText: query,
        variantId: `imported-lookup:${entity.id}`,
        label: entity.label,
        hint: entity.description ?? `From ${source.sourceName}`,
        commands: [command],
        chips: [{ kind: "source", label: source.sourceName }],
        confidence: 0.8,
      });
    });
  };

  async executeRemoteQuery(plan: RemoteQueryPlan): Promise<RemoteQueryResult> {
    const dataset = requireDataset(plan.sourceId);
    const operation = plan.operation;
    const result = (payload: RawGraphPayload): RemoteQueryResult => ({
      descriptor: { id: plan.sourceId, plan },
      payload,
      ...partitionPayloadIds(payload),
    });

    switch (operation.kind) {
      case "load":
        // Every bridge an opened file has (065): whether one lands is decided when it is spawned
        // (`withoutLooseBridges`), so a cached result or a respawn brings them once the file node is back.
        // A hierarchy answer carries each container's member count, so a top level reads "312 inside" (#263).
        if (operation.within) return result(withMemberCounts(dataset, withinPayload(dataset, operation.within)));
        // Too big to draw whole (#268): what is drawn is what find, expand or a path asks for.
        if (dataset.index.compact.nodeCount > LOAD_WHOLE_MAX_NODES) {
          throw new ImportedFileError(
            `${dataset.name} has ${formatCount(dataset.index.compact.nodeCount)} nodes, too many to draw at once (up to ${formatCount(LOAD_WHOLE_MAX_NODES)}). Find, expand or a path brings in what you ask for.`,
          );
        }
        return result(dataset.payload);
      case "lookup":
        return result(
          neighbourhood(
            dataset,
            resolveEntityNode(dataset, operation.entity),
            operation.depth,
            operation.direction,
            operation.limit,
          ),
        );
      case "expand":
        return result(
          expandAlongRelation(
            dataset,
            resolveEntityNode(dataset, operation.anchor),
            operation.property.id,
            operation.direction,
            operation.limit,
          ),
        );
      case "path": {
        const from = operation.sources.map((entity) => resolveEntityNode(dataset, entity));
        const to = operation.targets.map((entity) => resolveEntityNode(dataset, entity));
        const route = shortestPath(dataset, from, to, dataset.pathOptions);
        // No route ends the way Wikidata's does: the same words (`pathEndingText`).
        if (route.nodes.length === 0) {
          const named = (ids: readonly string[]) =>
            ids.map((id) => dataset.index.nodes.get(id)?.label ?? id).join(", ");
          throw new ImportedFileError(pathEndingText("none", `${named(from)} and ${named(to)}`));
        }
        return result(route);
      }
      case "match":
        return result(matchPayload(dataset, operation));
      case "semantic":
        // Not in `supportsRemoteOperation`; exhaustive so a new operation breaks the build here.
        throw new Error(`Remote operation "${operation.kind}" is not available for imported files.`);
    }
  }

  /**
   * An opened file's Dataset that left the Scene on its own and is still in the session (065): attached
   * and loaded again through Queries, as its import did, without reading its file again.
   */
  private async bringBack(dataset: ImportedDataset): Promise<void> {
    const binding = { sourceId: dataset.id, sourceName: dataset.name, connectorId: this.id };
    try {
      await runQueryCommand(attachSourceCommand(binding));
      const host = remoteHostForSource(binding, "load");
      if (!host) throw new ImportedFileError(`"${dataset.name}" can't be loaded into the Scene.`);
      await runQueryCommand(
        { family: "remote", proposal: proposalForPlan(planFor(host, { kind: "load" }), `Load ${dataset.name}`) },
        { sourceId: dataset.id },
      );
    } catch (error) {
      toast.error(`Couldn't expand ${dataset.name}.`, { description: errorMessage(error, "Unknown error") });
    }
  }

  /** The node menu's "Expand neighbours": one durable depth-1 lookup query. */
  private async expandNode(ctx: NodeContextActionContext): Promise<void> {
    const graph = useGraphStore.getState().brain.graph;
    const attrs = graph.hasNode(ctx.nodeId)
      ? (graph.getNodeAttributes(ctx.nodeId) as BrainNodeAttributes)
      : undefined;
    const datasetId = String(attrs?.properties?.[IMPORTED_DATASET_PROPERTY] ?? ctx.sourceId);
    const dataset = getImportedDataset(datasetId);
    const host = dataset
      ? remoteHostForSource({ sourceId: dataset.id, sourceName: dataset.name, connectorId: this.id }, "lookup")
      : null;
    if (!dataset || !host) {
      toast.error("This imported file is no longer loaded. Import it again to explore it.");
      return;
    }
    const label = typeof attrs?.label === "string" ? attrs.label : ctx.nodeId;
    const children = containmentChildren(dataset)(ctx.nodeId);
    const tooManyForALookup = linkCountOf(dataset, ctx.nodeId) > LOOKUP_LIMIT_DEFAULT;
    if (tooManyForALookup && children.length > 0 && !children.every((childId) => graph.hasNode(childId))) {
      // A big folder or topic opens one level down, all of it (#263): a lookup stops at 80 neighbours
      // and would show a few of its contents at random. Its other links come by a lookup, after.
      const rawId = parseImportedSceneId(ctx.nodeId)?.rawId ?? ctx.nodeId;
      const opening = proposalForPlan(
        planFor(host, { kind: "load", within: { roots: [rawId], depth: 1 } }),
        `Open ${label} in ${dataset.name}: what it holds, one level down.`,
      );
      try {
        await runQueryCommand({ family: "remote", proposal: opening }, { sourceId: dataset.id });
      } catch (error) {
        toast.error(`Couldn't expand ${label}.`, { description: errorMessage(error, "Unknown error") });
      }
      return;
    }
    const proposal = proposalForPlan(
      planFor(host, {
        kind: "lookup",
        entity: { id: ctx.nodeId, label },
        depth: 1,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      }),
      `Bring ${label} and its neighbors (1 hop) from ${dataset.name}.`,
    );
    try {
      await runQueryCommand({ family: "remote", proposal }, { sourceId: dataset.id });
    } catch (error) {
      toast.error(`Couldn't expand ${label}.`, { description: errorMessage(error, "Unknown error") });
    }
  }
}

export const importedConnector = new ImportedConnector();
