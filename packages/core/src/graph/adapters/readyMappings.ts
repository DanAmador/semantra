import type { BlueprintSummary } from "../blueprint/summary";
import type { ImportanceRule } from "../index/rankNodes";

import { applyMapping, fitPlaces, inferMapping, type GraphFile, type Mapping } from "./graphFiles";
import { NodeLinkParseError, type NodeLinkParseResult } from "./nodeLink";
import { isRecord } from "./nodeLinkFields";
import { CORPUS_READY_MAPPING } from "./ready/corpus";
import { GITHUB_READY_MAPPING } from "./ready/github";
import { GRAPHIFY_READY_MAPPING } from "./ready/graphify";
import { OBSIDIAN_READY_MAPPING } from "./ready/obsidian";

/**
 * Ready mappings (CONTEXT.md): Mappings offered for files of a known shape (#141). A drop is
 * matched against them before anything is inferred; the first whose shape the files fit, and
 * that reads them, reads them, and the Dataset records it ("Read with: Graphify").
 */

/** What one file must have for a ready mapping to read it. */
export interface FileShape {
  /** Top-level keys the file has. */
  keys: string[];
  /** Fields some record of a top-level collection carries, by the collection's key. */
  fields?: Record<string, string[]>;
}

export interface ReadyMapping {
  id: string;
  /** Its name for people: "Graphify". A Connector's is the Connector's own name. */
  name: string;
  /** The files it reads, in the order its Mapping names them. */
  shape: FileShape[];
  mapping: Mapping;
  /**
   * The Blueprint of the Dataset it was made on, in summary (#193), so its Blueprint can be drawn
   * before anything is loaded. A shipped one's comes from a bundled sample; one saved before
   * summaries were kept has none until it next reads a drop.
   */
  summary?: BlueprintSummary;
  /**
   * Draws a node by a number its file holds, not by its links (#276): the node's `property`, plus
   * that of everything under it along the `over` links (child to parent). Nodes without the
   * property keep sizing by links.
   */
  nodeSize?: { property: string; over: string };
  /** What "most important" means in its files, and how the most important ones are joined; absent: by links. */
  importance?: ImportanceRule;
}

/**
 * The Ready mappings the official Connectors carry, tried in this order: what a drop is matched
 * against when nothing else is passed. A private Connector's is never among them (#192): whoever
 * has that Connector passes its Ready mapping along (a private Connector's lives in its own
 * package, outside core), so a build without it carries none of it.
 */
export const READY_MAPPINGS: readonly ReadyMapping[] = [
  GRAPHIFY_READY_MAPPING,
  GITHUB_READY_MAPPING,
  CORPUS_READY_MAPPING,
  OBSIDIAN_READY_MAPPING,
];

const recordsIn = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : [];

const fits = (json: unknown, shape: FileShape): boolean => {
  if (!isRecord(json) || !shape.keys.every((key) => key in json)) return false;
  return Object.entries(shape.fields ?? {}).every(([key, fields]) => {
    const records = recordsIn(json[key]).filter(isRecord);
    return fields.every((field) => records.some((record) => record[field] !== undefined && record[field] !== null));
  });
};

/** Every order of a few files; more than four are never tried in all their orders. */
const orders = <T>(items: readonly T[]): T[][] =>
  items.length <= 1 || items.length > 4
    ? [[...items]]
    : items.flatMap((item, index) => orders([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));

/** The first ready mapping whose shape the files fit, with the files in its order; `null` for none. */
export const matchReadyMapping = (
  files: readonly GraphFile[],
  ready: readonly ReadyMapping[] = READY_MAPPINGS,
): { ready: ReadyMapping; files: GraphFile[] } | null => {
  for (const candidate of ready) {
    if (candidate.shape.length !== files.length) continue;
    const order = orders(files).find((ordered) => ordered.every((file, index) => fits(file.json, candidate.shape[index])));
    if (order) return { ready: candidate, files: order };
  }
  return null;
};

/** How a set of files was read: the result, the Mapping and file order it was read with, and the ready mapping, if any. */
export interface GraphFilesRead {
  result: NodeLinkParseResult;
  /** The Mapping it was read with: a ready mapping's with its places fitted to the files. */
  mapping: Mapping;
  /** The files in the Mapping's order. */
  files: GraphFile[];
  readWith: { id: string; name: string } | null;
}

/**
 * Read files as a drop does: with the first ready mapping that fits and reads them, its places
 * fitted to the files (`fitPlaces`), else with a Mapping inferred from them. Throws
 * `NodeLinkParseError` when nothing in the files is a graph.
 */
export const readGraphFiles = (
  files: readonly GraphFile[],
  ready: readonly ReadyMapping[] = READY_MAPPINGS,
): GraphFilesRead => {
  const match = matchReadyMapping(files, ready);
  if (match) {
    try {
      // Read with the places these files have, of the ones it names (#189).
      const mapping = fitPlaces(match.ready.mapping, match.files);
      const result = applyMapping(mapping, match.files);
      if (result.payload.nodes.length > 0) {
        return {
          result,
          mapping,
          files: match.files,
          readWith: { id: match.ready.id, name: match.ready.name },
        };
      }
    } catch {
      // A file of the shape that the ready mapping can't read: read it as the data suggests.
    }
  }
  const mapping = inferMapping(files);
  return { result: applyMapping(mapping, files), mapping, files: [...files], readWith: null };
};

/** What {@link readGraphFilesWith} says when the files are not the ready mapping's. */
const NOT_ITS_SHAPE = {
  one: "This file does not have the shape {name} reads.",
  other: "These files do not have the shape {name} reads.",
} as const;

/**
 * Read files with the one ready mapping a person chose, whatever else would fit them (#195): a
 * drop on a Connector's own entry in the Connector library, or on one of Your mappings. Nothing
 * else is tried and nothing is inferred, so files it cannot read are not read some other way:
 * throws `NodeLinkParseError`, worded for people, when they do not have its shape or it reads no
 * node from them.
 */
export const readGraphFilesWith = (files: readonly GraphFile[], ready: ReadyMapping): GraphFilesRead => {
  // A function, not the name itself, as the replacement: a name with `$` in it stays as written.
  const notItsShape = () =>
    new NodeLinkParseError((files.length === 1 ? NOT_ITS_SHAPE.one : NOT_ITS_SHAPE.other).replace("{name}", () => ready.name));
  const match = matchReadyMapping(files, [ready]);
  if (!match) throw notItsShape();
  // Read with the places these files have, of the ones it names (#189), as a drop is.
  const mapping = fitPlaces(ready.mapping, match.files);
  const result = applyMapping(mapping, match.files);
  if (result.payload.nodes.length === 0) throw notItsShape();
  return { result, mapping, files: match.files, readWith: { id: ready.id, name: ready.name } };
};

/**
 * The shape a later drop must fit to be read with a Mapping (#145): for each file, the top-level
 * keys the Mapping reads, and the fields it tells records apart, splits kinds and names links by.
 * A single node-link file's Mapping reads its nodes by their id field and its links by their kind.
 */
export const shapeOf = (mapping: Mapping, files: readonly GraphFile[]): FileShape[] =>
  files.map((file, index) => {
    const fields = new Map<string, Set<string>>();
    const need = (key: string, field?: string | null) => {
      const set = fields.get(key) ?? new Set<string>();
      if (field) set.add(field);
      fields.set(key, set);
    };
    if (mapping.kinds.length === 0) {
      if (index === 0 && isRecord(file.json)) {
        const json = file.json;
        need("nodes", mapping.fields.id);
        need(Array.isArray(json.links) ? "links" : "edges", mapping.fields.edgeKind);
      }
    } else {
      for (const kind of mapping.kinds) {
        for (const collection of kind.collections) {
          if (collection.file !== index) continue;
          need(collection.key, collection.id.from === "field" ? collection.id.field : null);
          if (collection.where) need(collection.key, collection.where.field);
          if (collection.links) need(collection.links.key, collection.links.kindField);
        }
      }
    }
    const withFields = [...fields].filter(([, set]) => set.size > 0);
    return {
      keys: [...fields.keys()],
      ...(withFields.length > 0 ? { fields: Object.fromEntries(withFields.map(([key, set]) => [key, [...set]])) } : {}),
    };
  });

/** A shipped or saved ready mapping by its id. */
export const readyMappingById = (id: string, ready: readonly ReadyMapping[] = READY_MAPPINGS): ReadyMapping | undefined =>
  ready.find((candidate) => candidate.id === id);
