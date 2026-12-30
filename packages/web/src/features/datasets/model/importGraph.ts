import { openGrouped } from "./openGrouped";
import { rereadImportedDataset } from "./rereadDataset";

import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { OpenedFrom } from "@/entities/query/lib/importedConnector/datasetGraph";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import {
  connectorRegistry,
  type ConnectorDefinition,
  type ConnectorId,
  type FileImportOptions,
  type ImportableFile,
  type ImportedSourceDescriptor,
  sceneEntryOf,
} from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { writeAs } from "@/features/interaction/state/recordingFence";
import { errorMessage } from "@/shared/lib/errors";

/**
 * Importing a graph file, connector-blind: the registry says which connector reads a
 * file (`fileImport`), that connector registers the data, and the scene only changes
 * through queries (attach, then a durable user `load` query that frames its result).
 *
 * Every import takes the same path, whoever asks: a drop on the Scene, the file picker, a sample,
 * or a drop on an entry of the Connector library (#195). That last one only adds what to read
 * with (`FileImportOptions.readWith`), which the importer carries to the read.
 *
 * A file's size as dropped rides with it on the same path (`ImportableFile.bytes`, #204): noted
 * where a `File` is read (`readGraphFile`) or a sample is fetched, and kept by the importer with
 * the source's files.
 */

/** A failed import. `message` is ready to show inline to people. */
export class GraphImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GraphImportError";
  }
}

export interface ImportedGraph extends ImportedSourceDescriptor {
  connectorId: ConnectorId;
  /**
   * The files were a Dataset already, with corrections, and reading it again with the Ready
   * mapping the person chose dropped them (#195). The import's notice says so.
   */
  correctionsDropped?: true;
}

const lowerName = (fileName: string): string => fileName.trim().toLowerCase();

/** The connector that reads this file name, by its declared extensions (graph files, then files it streams). */
export const importerFor = (fileName: string): ConnectorDefinition | undefined =>
  connectorRegistry
    .all()
    .find((connector) =>
      [...(connector.fileImport?.extensions ?? []), ...(connector.fileImport?.streamed ?? [])].some((ext) =>
        lowerName(fileName).endsWith(ext),
      ),
    );

/** Every graph-file extension some connector can import: what a refusal names. */
export const importableExtensions = (): string[] =>
  Array.from(new Set(connectorRegistry.all().flatMap((connector) => connector.fileImport?.extensions ?? [])));

/** Every extension a drop or the file picker takes: graph files, and files read a slice at a time (#268). */
export const acceptedExtensions = (): string[] =>
  Array.from(
    new Set([
      ...importableExtensions(),
      ...connectorRegistry.all().flatMap((connector) => connector.fileImport?.streamed ?? []),
    ]),
  );

/** `Couldn't import "x.json". <reason>` */
const importFailure = (fileName: string, reason: string): GraphImportError =>
  new GraphImportError(`Couldn't import "${fileName}". ${reason}`);

/**
 * Attach the source (once) and mint how it enters the Scene as a user query through the single
 * lever. User-authored on purpose: the result-framing seam frames user commits, so the
 * imported graph lands framed even when the scene already had other data.
 *
 * The connector says how this source enters (`sceneEntryFor`, #263). A small one draws whole: one
 * `load`, then, with file paths, it opens grouped by folder (`openGrouped.ts`) unless `grouped` is
 * false. A big one opens on its top level: one `load` within the top of its hierarchy (`Top of …`),
 * nothing for a source with no hierarchy, and the search opens, so the rest comes by find, expand
 * or a path.
 *
 * `load: false` attaches the source and draws nothing (the Obsidian plugin's first view): the person
 * asks for what to see, by a drop, a Local view, a search or Show the whole vault.
 *
 * `automatic`: nobody asked for it (the plugin's last view coming back), so its writes are no undo step.
 */
export const openImportedSource = async (
  source: {
    sourceId: string;
    sourceName: string;
    connectorId: ConnectorId;
  },
  grouped = true,
  load = true,
  automatic = false,
): Promise<void> => {
  const binding = { sourceId: source.sourceId, sourceName: source.sourceName, connectorId: source.connectorId };
  if (!useSceneDataSourceStore.getState().attachedSources.has(source.sourceId)) {
    await runQueryCommand(attachSourceCommand(binding));
  }
  if (!load) return;
  const host = remoteHostForSource(binding, "load");
  if (!host) throw new GraphImportError(`"${source.sourceName}" can't be loaded into the Scene.`);
  const entry = sceneEntryOf(host.connector, source.sourceId);
  if (entry.kind === "topLevel") {
    if (entry.within) {
      await runQueryCommand(
        {
          family: "remote",
          proposal: proposalForPlan(planFor(host, { kind: "load", within: entry.within }), `Top of ${source.sourceName}`),
        },
        { sourceId: source.sourceId, automatic },
      );
    }
    // The search box: what is not drawn is found from here.
    useCommandPaletteStore.getState().open();
    return;
  }
  await runQueryCommand(
    { family: "remote", proposal: proposalForPlan(planFor(host, { kind: "load" }), `Load ${source.sourceName}`) },
    { sourceId: source.sourceId, automatic },
  );
  // Open grouped (#122, #124): a dataset with file paths lands arranged and outlined by folder.
  if (grouped) writeAs(automatic)(() => openGrouped(source.sourceId));
};

/** A registered import's descriptor as its importer has it now: after a re-read, its counts and label. */
const describedNow = (imported: ImportedGraph): ImportedGraph => {
  const source = connectorRegistry
    .get(imported.connectorId)
    ?.fileImport?.listSources()
    .find((candidate) => candidate.sourceId === imported.sourceId);
  return source ? { ...source, connectorId: imported.connectorId } : imported;
};

/**
 * Read and register one file with the connector that reads its name, named `datasetName` when
 * given (a bundled sample). Nothing is opened: the Scene is as it was. Throws {@link GraphImportError}.
 */
const registerFile = async (
  file: ImportableFile & { datasetName?: string },
  options: FileImportOptions | undefined,
): Promise<ImportedGraph> => {
  const importer = importerFor(file.name);
  if (!importer?.fileImport) {
    const accepted = importableExtensions().join(", ") || ".json";
    throw importFailure(file.name, `Only graph files (${accepted}) can be imported.`);
  }
  try {
    // Off the main thread where the importer can: a big file never freezes the page.
    const source = importer.fileImport.importFileOffThread
      ? await importer.fileImport.importFileOffThread(file, options)
      : importer.fileImport.importFile(file, options);
    return { ...source, connectorId: importer.id };
  } catch (error) {
    throw importFailure(file.name, errorMessage(error, "The file could not be read."));
  }
};

/**
 * Bring a registered import into the Scene: attach it and load it, through Queries. When its
 * files were dropped on a Ready mapping the person chose (#195) and they were a Dataset already,
 * read another way, that Dataset is read again in place with the chosen mapping first
 * (`readAgainWith`: the importer checked that it can), its id and its Queries kept. `names`: the
 * files that were dropped, for a failure's message. `grouped`: whether it opens grouped
 * (`openGrouped.ts`). Throws {@link GraphImportError}.
 */
const open = async (registered: ImportedGraph, names: string, grouped = true, load = true): Promise<ImportedGraph> => {
  const { readAgainWith, ...described } = registered;
  let imported: ImportedGraph = described;
  if (readAgainWith) {
    const result = await rereadImportedDataset(imported.sourceId, { readWith: readAgainWith });
    if (!result.ok) throw importFailure(names, result.message);
    imported = { ...describedNow(imported), ...(result.correctionsDropped ? { correctionsDropped: true as const } : {}) };
  }
  try {
    await openImportedSource(imported, grouped, load);
  } catch (error) {
    if (error instanceof GraphImportError) throw error;
    throw importFailure(names, errorMessage(error, "The graph could not be loaded."));
  }
  return imported;
};

/**
 * Parse, register, attach and load one file, named `datasetName` when given (a bundled sample),
 * else by its file name. With `options.readWith` the file is read with that Ready mapping or not
 * at all: a file it cannot read is refused before anything is opened, so the Scene and its
 * Queries stay as they were. `opening.load: false` attaches it and draws nothing
 * ({@link openImportedSource}). Throws {@link GraphImportError}.
 */
export const importGraphFile = async (
  file: ImportableFile & { datasetName?: string },
  options?: FileImportOptions,
  opening: { load?: boolean } = {},
): Promise<ImportedGraph> => open(await registerFile(file, options), file.name, true, opening.load !== false);

/** Every source some importer has registered in this session, by id. */
const registeredSourceIds = (): Set<string> =>
  new Set(
    connectorRegistry
      .all()
      .flatMap((connector) => connector.fileImport?.listSources() ?? [])
      .map((source) => source.sourceId),
  );

/**
 * Several files, each on its own, with the Ready mapping the person chose (#195): every file is
 * read before any is opened, so a file the mapping cannot read changes nothing. What this drop
 * had registered by then is forgotten again, and the Scene and its Queries are as they were.
 */
const importEachWithChosen = async (
  files: readonly ImportableFile[],
  options: FileImportOptions,
): Promise<ImportedGraph[]> => {
  const known = registeredSourceIds();
  const registered: ImportedGraph[] = [];
  try {
    for (const file of files) registered.push(await registerFile(file, options));
  } catch (error) {
    for (const source of registered) {
      if (!known.has(source.sourceId)) connectorRegistry.get(source.connectorId)?.fileImport?.remove(source.sourceId);
    }
    throw error;
  }
  const imported: ImportedGraph[] = [];
  for (const [index, source] of registered.entries()) imported.push(await open(source, files[index].name));
  return imported;
};

/**
 * Files that describe one model (a liaison graph and its metadata), registered as one Dataset by their
 * importer, off the main thread where it can, as for one file. `null` when they are not one model, or
 * when no one importer can read them together: the caller reads them otherwise. Nothing is opened.
 * Throws {@link GraphImportError}.
 */
const registerTogether = async (
  files: readonly ImportableFile[],
  options: FileImportOptions | undefined,
): Promise<ImportedGraph | null> => {
  const importer = importerFor(files[0].name);
  const fileImport = importer?.fileImport;
  if (!fileImport || !(fileImport.importTogether || fileImport.importTogetherOffThread)) return null;
  if (!files.every((file) => importerFor(file.name) === importer)) return null;
  let source: ImportedSourceDescriptor | null;
  try {
    source = fileImport.importTogetherOffThread
      ? await fileImport.importTogetherOffThread(files, options)
      : fileImport.importTogether!(files, options);
  } catch (error) {
    throw importFailure(fileNamesOf(files), errorMessage(error, "The files could not be read."));
  }
  return source ? { ...source, connectorId: importer.id } : null;
};

const fileNamesOf = (files: readonly ImportableFile[]): string => files.map((file) => file.name).join(", ");

/**
 * Files dropped together that describe one model (a liaison graph and its metadata) import as
 * one dataset when their importer can join them; otherwise each imports on its own, in order.
 * With `options.readWith`, the chosen Ready mapping says which: one that reads several files reads
 * them together, one that reads a single file reads each on its own, as a drop anywhere would.
 */
export const importGraphFiles = async (
  files: readonly ImportableFile[],
  options?: FileImportOptions,
): Promise<ImportedGraph[]> => {
  const together = files.length > 1 ? await registerTogether(files, options) : null;
  if (together) return [await open(together, fileNamesOf(files))];
  if (options?.readWith && files.length > 1) return importEachWithChosen(files, options);
  const imported: ImportedGraph[] = [];
  for (const file of files) imported.push(await importGraphFile(file, options));
  return imported;
};

/**
 * A folder's file opened under its file node (065): `files[0]` read as its own Dataset, tied to the
 * node by `openedFrom`, through the same import a drop of it takes. The other files (a liaison
 * graph's metadata beside it, listed in `openedFrom.with`) are read with it when they describe one
 * model with it; otherwise it is read alone, and they are not read at all. Attached and loaded as any
 * import is, but not opened grouped: the Scene keeps the folder's Grouping. An open that fails once
 * its files are read leaves no trace of them (no Dataset, no source), so its node still offers Expand.
 * Throws {@link GraphImportError}.
 */
export const importOpenedFile = async (
  files: readonly ImportableFile[],
  openedFrom: OpenedFrom,
): Promise<ImportedGraph> => {
  const [file, ...others] = files;
  if (!file) throw new GraphImportError("There is no file to open.");
  const known = registeredSourceIds();
  const attached = new Set(useSceneDataSourceStore.getState().attachedSources.keys());
  const together = others.length > 0 ? await registerTogether(files, { openedFrom }) : null;
  const { with: _readWith, ...alone } = openedFrom;
  const registered = together ?? (await registerFile(file, { openedFrom: alone }));
  try {
    return await open(registered, together ? fileNamesOf(files) : file.name, false);
  } catch (error) {
    if (!attached.has(registered.sourceId) && useSceneDataSourceStore.getState().attachedSources.has(registered.sourceId)) {
      await runQueryCommand({ family: "structural", kind: "detach", sourceId: registered.sourceId });
    }
    if (!known.has(registered.sourceId)) connectorRegistry.get(registered.connectorId)?.fileImport?.remove(registered.sourceId);
    throw error;
  }
};

/**
 * Read a picked or dropped `File`, noting its size as dropped (#204); a file over the importer's
 * limit is never read.
 */
const readGraphFile = async (file: File): Promise<ImportableFile> => {
  const maxBytes = importerFor(file.name)?.fileImport?.maxBytes;
  if (maxBytes !== undefined && file.size > maxBytes) {
    throw importFailure(
      file.name,
      `This file is larger than ${Math.round(maxBytes / (1024 * 1024))} MB. Try a smaller graph file.`,
    );
  }
  // A file its importer reads a slice at a time is handed over as it is (#268): never one string.
  const lower = lowerName(file.name);
  if (importerFor(file.name)?.fileImport?.streamed?.some((ext) => lower.endsWith(ext))) {
    return { name: file.name, text: "", bytes: file.size, blob: file };
  }
  try {
    return { name: file.name, text: await file.text(), bytes: file.size };
  } catch {
    throw importFailure(file.name, "The file could not be read.");
  }
};

/** Read a picked or dropped `File` and import it. */
export const importGraphFromFile = async (file: File, options?: FileImportOptions): Promise<ImportedGraph> =>
  importGraphFile(await readGraphFile(file), options);

/** Read picked or dropped `File`s and import them, together when they describe one model. */
export const importGraphFromFiles = async (files: readonly File[], options?: FileImportOptions): Promise<ImportedGraph[]> =>
  importGraphFiles(await Promise.all(files.map(readGraphFile)), options);

/**
 * The file name a link names, its `.gz` dropped (#272): `…/mathlib-proofmap.ndjson.gz?token=…` is
 * `mathlib-proofmap.ndjson`, so the importer that reads that name reads it, unpacked as it arrives.
 */
export const fileNameOfLink = (url: string): string => {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    throw new GraphImportError(`This is not a link: ${url}`);
  }
  const last = decodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
  return last.toLowerCase().endsWith(".gz") ? last.slice(0, -3) : last;
};

/**
 * Fetch a file from a link and import it (#272), only when the person asks: a Lean proof map, gzip
 * or not, is unpacked and indexed on the read Worker as it streams in, then opens as the same file
 * dropped would. Throws {@link GraphImportError}.
 */
export const importGraphFromLink = async (url: string, options?: FileImportOptions): Promise<ImportedGraph> => {
  const name = fileNameOfLink(url.trim());
  if (!importerFor(name)?.fileImport?.streamed?.some((ext) => lowerName(name).endsWith(ext))) {
    throw importFailure(name || url, "Only a Lean proof map (.ndjson, or .ndjson.gz) can be opened from a link.");
  }
  return importGraphFile({ name, text: "", url: url.trim() }, options);
};
