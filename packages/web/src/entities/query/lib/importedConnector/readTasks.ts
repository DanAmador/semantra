import {
  applyMapping,
  canJoinGraphFiles,
  compactGraphBuffers,
  createProofMapBuilder,
  NdjsonParseError,
  nodeLine,
  inferMapping,
  isRdfXmlFileName,
  isTurtleFileName,
  RdfParseError,
  parseRdfXml,
  parseTurtle,
  rdfDeclaresOnly,
  rdfToBlueprint,
  rdfTriplesToNodeLink,
  readGraphFiles,
  readGraphFilesWith,
  type Blueprint,
  type CompactGraph,
  type GraphFile,
  type GraphFilesRead,
  type Mapping,
  type ReadyMapping,
} from "@semantra/core";

import { ImportedFileError } from "./errors";

import { sendRequest } from "@/shared/api/network";
import { transferring } from "@/shared/lib/offThread";

/**
 * Reading files is pure work on plain data (parse the JSON, find the Mapping, read the graph),
 * the heaviest part of an import or a Mapping correction on a big model: it runs here, on a
 * Worker when the browser has one (`read.worker.ts`, run through `readRunner.ts`), so the page
 * keeps answering meanwhile.
 * Nothing in this module may touch a store, the DOM or React: the Worker imports it.
 */

export interface FileText {
  name: string;
  text: string;
  /**
   * The name people see, when it should not be the file's stem: a bundled sample says what it
   * is (#179). The Dataset's id still comes from `name`, so a saved Scene finds it again.
   */
  datasetName?: string;
  /** Its size as dropped, in bytes, when whoever read it noted one (`ImportableFile.bytes`, #204). */
  bytes?: number;
  /** The File itself, for a file read a slice at a time (a Lean proof map, #268); then `text` is empty. */
  blob?: Blob;
  /**
   * Where to fetch it from, for a proof map opened from a link (#272): fetched, gzip unpacked and
   * indexed on the read Worker as it streams in. Then `text` is empty and there is no `blob`.
   */
  url?: string;
}

/**
 * A file as read, with its size as dropped when that was noted (#204). The size rides on the file
 * itself: core hands the files it was given back as they are, in the Mapping's order, and a Worker
 * copies them whole, so a file keeps its size through every read, re-read and stack.
 */
export interface SizedGraphFile extends GraphFile {
  bytes?: number;
  /**
   * Set on an RDF file that only declares a vocabulary (classes and properties, no instances): its
   * `json` is an empty graph, the Dataset's Blueprint is the file's (`rdfToBlueprint`), and
   * `classes` is the file read as a graph of its classes, for when the person asks to see that
   * instead (161). Rides on the file like `bytes`, so a re-read keeps it.
   */
  declared?: { blueprint: Blueprint; classes: unknown };
  /**
   * The File, for a Lean proof map (#268): its `json` is null, its index was built from the File a
   * slice at a time, and a node's long text (a doc string) is read back from it. It stays local.
   */
  blob?: Blob;
}

/** The Blueprint a lone file declares (an RDF file of classes and properties), when it does. */
export const declaredBlueprintOf = (files: readonly GraphFile[]): Blueprint | undefined =>
  files.length === 1 ? (files[0] as SizedGraphFile).declared?.blueprint : undefined;

const EMPTY_GRAPH = { directed: true, nodes: [], links: [] };

/** A file's text read: its JSON, and for an RDF file of classes and properties only, what it declares. */
const readText = (name: string, text: string): Pick<SizedGraphFile, "json" | "declared"> => {
  const triples = isRdfXmlFileName(name) ? parseRdfXml(text) : isTurtleFileName(name) ? parseTurtle(text) : null;
  if (!triples) return { json: JSON.parse(text) as unknown };
  if (triples.length === 0) throw new RdfParseError("The file holds no RDF statements.");
  const graph = rdfTriplesToNodeLink(triples);
  if (!rdfDeclaresOnly(triples)) return { json: graph };
  return { json: EMPTY_GRAPH, declared: { blueprint: rdfToBlueprint(triples), classes: graph } };
};

/**
 * A file's text as the JSON a graph is read from: JSON parsed, RDF/XML (`.rdf`, `.owl`) and Turtle
 * (`.ttl`) read as a node-link graph (`rdfTriplesToNodeLink`). Throws what the parse throws.
 */
export const parseGraphText = (name: string, text: string): unknown => {
  // Stacked onto a Dataset, a file of classes adds them as a graph, as before 161.
  const read = readText(name, text);
  return read.declared ? read.declared.classes : read.json;
};

/** A dropped file read; an RDF file of classes and properties only is an empty graph that declares a Blueprint. */
export const readJson = (file: FileText): SizedGraphFile => {
  try {
    const { json, declared } = readText(file.name, file.text);
    return {
      name: file.name,
      json,
      ...(file.bytes === undefined ? {} : { bytes: file.bytes }),
      ...(declared ? { declared } : {}),
    };
  } catch (error) {
    if (error instanceof ImportedFileError) throw error;
    if (error instanceof RdfParseError) throw new ImportedFileError(`This RDF file can't be read: ${error.message}`);
    if (error instanceof Error && error.name === "RangeError") {
      throw new ImportedFileError(`The file could not be parsed: ${error.message}`);
    }
    throw new ImportedFileError("This file is not valid JSON, so it can't be read as a graph.");
  }
};

/** How files are read: with the first of these ready mappings that fits, or with the one chosen. */
export interface ReadWith {
  /** Every ready mapping a drop is matched against, in the order they are tried. */
  readyMappings: readonly ReadyMapping[];
  /**
   * The one ready mapping the person chose (#195): the files are read with it, whatever else
   * fits, and not at all when it cannot read them.
   */
  chosen?: ReadyMapping;
}

/**
 * Several files dropped on a chosen ready mapping that reads one file are several Datasets, each
 * read with it, as the same files dropped anywhere else would be. A chosen mapping of several
 * files reads them together, or not at all.
 */
export const readsEachOnItsOwn = (chosen: ReadyMapping): boolean => chosen.shape.length === 1;

const read = (files: readonly GraphFile[], how: ReadWith): GraphFilesRead =>
  how.chosen ? readGraphFilesWith(files, how.chosen) : readGraphFiles(files, how.readyMappings);

/** How much of a File is read at a time while indexing it: the file is never one string. */
export const INDEX_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * A Lean proof map File (NDJSON, `tools/lean-proofmap`) read into a compact index (#264), a slice
 * at a time. Its doc strings and URLs stay in the File: {@link readNodeRecord} reads one back.
 */
export const indexProofMapFile = async (file: Blob, chunkBytes = INDEX_CHUNK_BYTES): Promise<CompactGraph> => {
  const build = createProofMapBuilder();
  try {
    for (let at = 0; at < file.size; at += chunkBytes) {
      build.push(new Uint8Array(await file.slice(at, at + chunkBytes).arrayBuffer()));
    }
    return build.finish();
  } catch (error) {
    if (error instanceof NdjsonParseError) throw new ImportedFileError(`This file can't be read as a proof map: ${error.message}`);
    throw error;
  }
};

/** How many unpacked bytes gather before they are folded into the kept Blob, so the chunks can go. */
const FOLD_BYTES = 16 * 1024 * 1024;

/** Whether bytes start as gzip does (1f 8b). */
const isGzip = (bytes: Uint8Array): boolean => bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

/**
 * A stream's bytes, unpacked as they arrive when they are gzip (told by their first two bytes, so a
 * server that already unpacked them, `Content-Encoding: gzip`, reads the same).
 */
const unpacked = async (body: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> => {
  const reader = body.getReader();
  let first = await reader.read();
  // Two bytes tell gzip: a first chunk of one byte waits for the next.
  while (!first.done && first.value.length < 2) {
    const next = await reader.read();
    if (next.done) break;
    const joined = new Uint8Array(first.value.length + next.value.length);
    joined.set(first.value);
    joined.set(next.value, first.value.length);
    first = { done: false, value: joined };
  }
  const head = first.done ? new Uint8Array(0) : first.value;
  const rest = new ReadableStream<Uint8Array>({
    start: (controller) => {
      if (head.length > 0) controller.enqueue(head);
    },
    pull: async (controller) => {
      const next = await reader.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  if (!isGzip(head)) return rest;
  // A gzip stream's writable side takes any BufferSource, Uint8Array among them; TypeScript reads the pair invariantly.
  return rest.pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>);
};

/** A proof map read from a stream: its index, and its unpacked bytes, kept for {@link readNodeRecord}. */
export interface StreamedProofMap {
  graph: CompactGraph;
  blob: Blob;
}

/**
 * A proof map read from a stream of its bytes (gzip or not) into a compact index (#272), a chunk at a
 * time as they arrive: the text is never one string. The unpacked bytes are kept as a Blob, which the
 * browser may keep on disk, so a node's doc string is read back as from a dropped File.
 */
export const indexProofMapStream = async (body: ReadableStream<Uint8Array>): Promise<StreamedProofMap> => {
  const build = createProofMapBuilder();
  const kept: BlobPart[] = [];
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  const fold = () => {
    if (pending.length === 0) return;
    kept.push(new Blob(pending as BlobPart[]));
    pending = [];
    pendingBytes = 0;
  };
  const reader = (await unpacked(body)).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      build.push(value);
      pending.push(value);
      pendingBytes += value.length;
      if (pendingBytes >= FOLD_BYTES) fold();
    }
    fold();
    return { graph: build.finish(), blob: new Blob(kept) };
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    if (error instanceof NdjsonParseError) throw new ImportedFileError(`This file can't be read as a proof map: ${error.message}`);
    if (error instanceof TypeError) throw new ImportedFileError(`The proof map stopped arriving or could not be unpacked: ${error.message}`);
    throw error;
  }
};

/**
 * A proof map fetched from a link (#272), unpacked and indexed as it arrives ({@link indexProofMapStream}).
 * Only ever called when the person asks for the link.
 */
export const fetchProofMap = async (url: string, fetcher: typeof fetch = sendRequest): Promise<StreamedProofMap> => {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch (error) {
    throw new ImportedFileError(`The proof map could not be fetched from ${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new ImportedFileError(`The proof map could not be fetched from ${url}: the server answered ${response.status}.`);
  if (!response.body) throw new ImportedFileError(`The proof map at ${url} came back empty.`);
  return indexProofMapStream(response.body);
};

/**
 * The record a node came from, read back from its File (a declaration's `doc` and `url`), or null
 * for a node that came from no line. On demand, so the index holds no long text.
 */
export const readNodeRecord = async (
  file: Blob,
  graph: CompactGraph,
  node: number,
): Promise<Record<string, unknown> | null> => {
  const line = nodeLine(graph, node);
  if (!line) return null;
  return JSON.parse(await file.slice(line.start, line.end).text()) as Record<string, unknown>;
};

export const readTasks = {
  /**
   * Dropped files, read as a drop reads them: parsed, then with a ready mapping whose shape they
   * fit, else their inferred Mapping. `together`: files that must describe one model, `null`
   * when they don't (the caller imports each on its own). With a chosen ready mapping, that
   * mapping says whether the files are one model ({@link readsEachOnItsOwn}).
   */
  readDropped: (input: ReadWith & { files: FileText[]; together: boolean }) => {
    const graphFiles = input.files.map(readJson);
    if (input.together && (input.chosen ? readsEachOnItsOwn(input.chosen) : !canJoinGraphFiles(graphFiles))) return null;
    return read(graphFiles, input);
  },
  /**
   * Files already parsed, read the same way. `order` says where each file it returns was among the
   * files given: a ready mapping reads its files in its own order, and a Worker hands back copies,
   * so the caller cannot tell the files apart by identity.
   */
  readGraphFiles: (input: ReadWith & { files: GraphFile[] }) => {
    const result = read(input.files, input);
    return { ...result, order: result.files.map((file) => input.files.indexOf(file)) };
  },
  applyMapping: (input: { mapping: Mapping; files: GraphFile[] }) => applyMapping(input.mapping, input.files),
  inferMapping: (input: { files: GraphFile[] }) => inferMapping(input.files),
  /**
   * A proof map File indexed (#264); the index's buffers move to the page rather than being copied.
   * A dropped `.ndjson` is read here (#268), and its Dataset answers every query from the index.
   */
  indexProofMap: async (input: { file: Blob; chunkBytes?: number }) => {
    const graph = await indexProofMapFile(input.file, input.chunkBytes);
    return transferring(graph, compactGraphBuffers(graph));
  },
  /**
   * A proof map fetched from a link (#272), gzip unpacked as it streams in, indexed as for a File.
   * The unpacked bytes come back as a Blob (a handle, not a copy), so the Dataset reads doc strings
   * from it as from a dropped File.
   */
  indexProofMapUrl: async (input: { url: string }) => {
    const fetched = await fetchProofMap(input.url);
    return transferring(fetched, compactGraphBuffers(fetched.graph));
  },
};
