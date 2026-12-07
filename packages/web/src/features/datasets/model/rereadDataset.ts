import {
  applyMapping,
  NodeLinkParseError,
  type GraphFile,
  type Mapping,
  type MappingReadings,
} from "@semantra/core";

import { ImportedFileError, readImportedDatasetAgainOffThread } from "@/entities/query/lib/importedConnector";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { readRunner } from "@/entities/query/lib/importedConnector/readRunner";
import { allReadyMappings, readyMappingOf } from "@/entities/query/lib/importedConnector/savedMappings";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { correctionCount } from "@/features/datasets/model/datasetCorrections";
import { useSinkStalenessStore } from "@/features/scene/query-explorer/sinkStalenessStore";
import { rerunStructuralQueries } from "@/features/scene/query-explorer/structuralQueryControls";

/**
 * Reading an imported Dataset again, in place (#88 stacking files, #144 a correction): the
 * Dataset keeps its id and name (the exception in `importedConnector/identity.ts`), so node ids
 * and the Scene's queries survive; its files are read into a new graph, and the queries bound
 * to it run again through the single lever (`rerunStructuralQueries`), never by ingesting here.
 */

export interface DatasetChange {
  /** A corrected Mapping for the same files. */
  mapping?: Mapping;
  /** Files stacked onto the Dataset; the Mapping is inferred again for all files, keeping the readings. */
  addFiles?: GraphFile[];
  /** Read the files fresh, as the data suggests, instead of with the ready mapping that read them (#145). */
  fresh?: true;
  /**
   * Read the files with this Ready mapping, by its id, whatever else fits them (#195): the files
   * were dropped on its entry in the Connector library after they were already a Dataset.
   */
  readWith?: string;
  /**
   * New contents for the Dataset's files, read with the Mapping it has: a Connector that fetches
   * and then reads (GitHub) handing over what it fetched again. Replaces the files whole.
   */
  replaceFiles?: GraphFile[];
}

export type RereadResult =
  | {
      ok: true;
      /**
       * Reading with another Ready mapping (`readWith`) took the place of a Mapping that held
       * corrections: they are gone, and whoever asked says so (#195).
       */
      correctionsDropped?: true;
    }
  | { ok: false; message: string };

const MESSAGES = {
  gone: "This Dataset is no longer loaded. Import its files again to read them.",
  mappingGone: "The mapping chosen to read these files is no longer here.",
  nothingToAdd: "\"{file}\" has nothing to add: no list of nodes or records was found in it.",
} as const;

/** The names counted, plus "" (records or links without one) when they don't add up to all. */
const namesOf = (counts: Record<string, number>, total: number): Set<string> => {
  const names = new Set(Object.keys(counts));
  if (Object.values(counts).reduce((sum, count) => sum + count, 0) < total) names.add("");
  return names;
};

/**
 * The readings a Mapping inferred again for more files carries over: each kind's and each
 * relation's, matched by the name the files give it (`inferred`, read without corrections, says
 * which names the files still have). A reading whose kind or relation the new read no longer
 * has is dropped: a kind the join renamed loses its corrections.
 */
const carryReadings = (readings: MappingReadings, inferred: Mapping, files: readonly GraphFile[]): MappingReadings => {
  const { stats } = applyMapping(inferred, files);
  const kinds = namesOf(stats.kindCounts, stats.nodeCount);
  const relations = namesOf(stats.relationCounts, stats.linkCount);
  return {
    ...readings,
    kinds: readings.kinds.filter((reading) => kinds.has(reading.kind)),
    relations: readings.relations.filter((reading) => relations.has(reading.relation)),
  };
};

/** How a change reads the files: the Mapping, the files in its order, and the ready mapping, if any. */
interface ReadPlan {
  mapping: Mapping;
  files: GraphFile[];
  /**
   * Where each of `files` was among the files given to the plan. The read runs on a Worker, which
   * hands back copies, so a stacked file is found again by its place, never by identity.
   */
  order: number[];
  readWith: ImportedDataset["readWith"];
  /** The files are read as the data suggests because the person asked for it (#145), not because nothing else could read them. */
  readFresh: boolean;
}

/**
 * How a change reads the files. A correction keeps the Dataset's files and ready mapping. A chosen
 * ready mapping reads them or throws, and brings its own readings. Files
 * stacked on are read as a drop is (#141): with a ready mapping whose shape they now fit, in its
 * order of files, else with a Mapping inferred again; either way the Dataset's corrections carry
 * over, unless the ready mapping brings its own. Throws core's {@link NodeLinkParseError}.
 */
const planFor = async (dataset: ImportedDataset, change: DatasetChange, files: GraphFile[]): Promise<ReadPlan> => {
  // The files as given, in the order given.
  const order = files.map((_, index) => index);
  // The inferring and reading run on the read Worker (`readRunner.ts`), off the main thread.
  if (change.fresh) {
    return { mapping: await readRunner.run("inferMapping", { files }), files, order, readWith: null, readFresh: true };
  }
  if (change.readWith) {
    const chosen = readyMappingOf(change.readWith);
    if (!chosen) throw new ImportedFileError(MESSAGES.mappingGone);
    const read = await readRunner.run("readGraphFiles", { files, readyMappings: [], chosen });
    return { mapping: read.mapping, files: read.files, order: read.order, readWith: read.readWith, readFresh: false };
  }
  // A correction, and a plain re-read, keep how the files came to be read.
  const readFresh = dataset.readFresh === true;
  if (change.mapping) return { mapping: change.mapping, files, order, readWith: dataset.readWith, readFresh };
  if (!change.addFiles?.length) return { mapping: dataset.fileMapping, files, order, readWith: dataset.readWith, readFresh };
  const read = await readRunner.run("readGraphFiles", { files, readyMappings: allReadyMappings() });
  const { mapping } = read;
  const ownReadings = mapping.readings.kinds.length > 0 || mapping.readings.relations.length > 0;
  return {
    mapping: ownReadings
      ? mapping
      : { ...mapping, readings: carryReadings(dataset.fileMapping.readings, mapping, read.files) },
    files: read.files,
    order: read.order,
    readWith: read.readWith,
    // Files stacked on are read as a drop is: nobody chose inference, if that is what read them.
    readFresh: false,
  };
};

/** Whether the Mapping reads anything from the file at this place among the files. */
const readsFile = (mapping: Mapping, file: number): boolean =>
  mapping.kinds.length === 0
    ? file === 0
    : mapping.kinds.some((kind) => kind.collections.some((collection) => collection.file === file));

const reread = async (datasetId: string, change: DatasetChange): Promise<RereadResult> => {
  const dataset = getImportedDataset(datasetId);
  if (!dataset) return { ok: false, message: MESSAGES.gone };
  const added = change.addFiles ?? [];
  const files = change.replaceFiles ?? [...dataset.files, ...added];
  // Read with another Ready mapping, the Mapping the Dataset had goes, its corrections with it.
  const dropsCorrections =
    change.readWith !== undefined && change.readWith !== dataset.readWith?.id && correctionCount(dataset) > 0;
  let next: ImportedDataset;
  try {
    const plan = await planFor(dataset, change, files);
    // A stacked file the Mapping reads nothing from would change the read without adding to it.
    // The stacked files came after the Dataset's own: each is found by that place in the read's order.
    const unread = added.find((_, index) => !readsFile(plan.mapping, plan.order.indexOf(dataset.files.length + index)));
    if (unread) return { ok: false, message: fillMessage(MESSAGES.nothingToAdd, { file: unread.name }) };
    next = await readImportedDatasetAgainOffThread(dataset, plan.files, plan.mapping, plan.readWith, plan.readFresh);
  } catch (error) {
    if (error instanceof ImportedFileError || error instanceof NodeLinkParseError) {
      return { ok: false, message: error.message };
    }
    throw error;
  }

  // The nodes this read drops and spawns are not nodes the sinks missed: no sink counts them as
  // pending, and when it is over (or has thrown) the sinks score what is there now.
  const release = useSinkStalenessStore.getState().absorb();
  try {
    useImportedDatasetStore.getState().add(next);
    // A Dataset's id is its scene source id, as `openImportedSource` binds it: every query
    // reading this Dataset (load, lookup, expand, path, match) names it in its plan.
    const bound = useNamedQueryStore
      .getState()
      .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.sourceId === dataset.id);
    await rerunStructuralQueries(bound.map((query) => query.id));
  } finally {
    release();
  }
  return dropsCorrections ? { ok: true, correctionsDropped: true } : { ok: true };
};

/** One re-read per Dataset at a time, in the order asked: each reads what the one before left. */
const queues = new Map<string, Promise<unknown>>();

/** Read an imported Dataset again, in place: same id, same queries, new graph. */
export const rereadImportedDataset = (datasetId: string, change: DatasetChange): Promise<RereadResult> => {
  const run = (queues.get(datasetId) ?? Promise.resolve()).then(() => reread(datasetId, change));
  const settled = run.catch(() => undefined);
  queues.set(datasetId, settled);
  void settled.then(() => {
    if (queues.get(datasetId) === settled) queues.delete(datasetId);
  });
  return run;
};

/**
 * A Dataset dropped as an RDF file of classes and properties only, an empty Dataset of the file's
 * Blueprint (161), read again in place as a graph of its classes, as a drop read it before: the
 * file's classes graph replaces its empty one, read as the data suggests.
 */
export const showClassesAsGraph = (datasetId: string): Promise<RereadResult> => {
  const [file, ...others] = getImportedDataset(datasetId)?.files ?? [];
  if (!file?.declared || others.length > 0) return Promise.resolve({ ok: false, message: MESSAGES.gone });
  const { declared, ...rest } = file;
  return rereadImportedDataset(datasetId, { fresh: true, replaceFiles: [{ ...rest, json: declared.classes }] });
};
