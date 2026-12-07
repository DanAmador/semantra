import { nameWords } from "../blueprint/names";
import type { RelationCharacter } from "../blueprint/types";

import { kindPlaces, mappedPlaces } from "./mappingRoles";
import {
  detectNodeLinkFields,
  NodeLinkParseError,
  readNodeLink,
  type NodeLinkFieldMapping,
  type NodeLinkParseResult,
} from "./nodeLink";
import {
  detectEdgeKindField,
  detectIdField,
  isRecord,
  linkEnds,
  nonEmptyString,
  positionCandidates,
  positionLike,
  positionSourceNamed,
  toId,
  type RawRecord,
} from "./nodeLinkFields";

/**
 * Several JSON files, one graph, read through a Mapping (CONTEXT.md). An exporter often splits
 * one model across files: a CAD liaison graph (parts keyed by mesh index, and their contacts) and
 * a metadata file (the same parts with more measures, and the part groups that hold them).
 *
 * {@link inferMapping} works out how to read a set of files and returns it as plain JSON;
 * {@link applyMapping} reads files with a Mapping, inferred just now or saved from before:
 *
 * - **Collections.** Each top-level list of records, or object of records keyed by id, is a
 *   collection (`parts`, `partGroups`); a node-link file's `nodes` is one, and its `links`
 *   or `edges` are its links.
 * - **Kinds.** Collections from different files whose ids overlap (90% of the smaller) describe
 *   the same records and join into one kind, their fields merged; a kind is named after its
 *   collection (`partGroups` -> "Part group", a generic `nodes` giving way to `parts`). A
 *   collection whose records carry a type field (`type: person | company`) is one kind per
 *   type, named as the field says (#142).
 * - **Nested records.** Records nested in a record's list (`children: [{…}]`) are records of the
 *   collection too; the list then holds their ids, so it reads as `contains` like any member list.
 * - **Relations.** A field listing other records' ids is a relation from the record to each:
 *   `contains` when it forms a tree (each record listed once, as a group lists its parts),
 *   else named after the field. A single id is a relation when it is text, or a number whose
 *   field name says so (`parent_id`); a number that merely matches an index is not. A single
 *   id in a field named for a parent (`parent_id`) is `contains`, from the parent to the record.
 * - **Fields.** Once the files are one graph, the node-link reader's field roles (id, label,
 *   position, link kind) are detected on it and kept in the Mapping too.
 * - **Places.** When two files both place their records (a CAD export's `center_world`, its
 *   metadata's `center`), the one that places the most records is read first, and each other
 *   file's own place fills in where it has none (#189).
 * - **Readings.** The corrections made to it (#158): each kind's field roles, name and cut,
 *   hidden fields, relation names, meanings and directions. Inferred, it has none.
 *
 * A single node-link file's Mapping is its field roles alone, read exactly as `parseNodeLink`.
 */

export interface GraphFile {
  name: string;
  json: unknown;
}

/** Where some of a kind's records come from. */
export interface MappingCollection {
  /** The file's place among the files read together. */
  file: number;
  /** Its top-level key (`parts`), or `nodes` for a node-link file's node list. */
  key: string;
  /** Records keyed by the object's keys, or carrying their id in a field. */
  id: { from: "key" } | { from: "field"; field: string };
  /** A node-link file's links: their list's key, and the field naming each link's kind. */
  links?: { key: string; kindField: string | null };
  /** The records' own field holding their nested child records (`children`), read as records too. */
  nested?: string;
  /**
   * Only the records whose field has this value: one kind of a collection split by its type
   * field. `value: ""` holds the records that carry no type, named after the collection.
   */
  where?: { field: string; value: string };
}

/** A kind of record, and the collections its records come from, joined on their ids. */
export interface MappingKind {
  name: string;
  collections: MappingCollection[];
}

/** A field whose values are other records' ids: a relation from each record to them. */
export interface MappingRelation {
  kind: string;
  field: string;
  target: string;
  /** `contains` for a list that holds members or a parent pointer, else the field's name. */
  name: string;
  /** The field names each record's parent: the relation runs from the target to the record. */
  parent?: true;
}

/** What a field is for, as the Mapping panel says it. */
export type MappingFieldRole =
  | "name"
  | "group"
  | "place"
  | "measure"
  | "path"
  | "description"
  | "reference"
  | "id"
  | "keep"
  | "hide";

/** One kind's corrections. The kind is named as the files name it. */
export interface MappingKindReading {
  /** `Part`, Graphify's `code`, or "" for records without a kind. */
  kind: string;
  /** The name it is shown under; absent when unchanged. */
  rename?: string;
  /** Roles set for this kind; a field not listed reads as the data suggests. */
  roles: Record<string, MappingFieldRole>;
  /** Cut `part^assembly` names at `^`; absent: as detected. */
  cutAtCaret?: boolean;
}

/** One relation's corrections. The relation is named as the files name it. */
export interface MappingRelationReading {
  relation: string;
  rename?: string;
  /** What it means; absent: as the data suggests. */
  meaning?: RelationCharacter;
  /** Containment and dependency only: read each link from its target to its source. */
  flipped?: boolean;
}

/**
 * The corrections made to a Mapping (#158), each one something the Mapping panel lets a user
 * set. Absent means "as the data suggests", so an inferred Mapping holds none.
 *
 * - **Roles** are per kind. A Name set here is the label only (not also a property) unless
 *   the kind's names are cut at `^`, when the raw field stays for the full name. A hidden
 *   field is left out of that kind's properties and Blueprint; hiding the id or kind field
 *   leaves out only its copy in the properties, since each node is still read by it. A field
 *   given any other role keeps its empty values (`null`).
 * - **Relations:** a meaning wins over what the data suggests (containment reads parent to
 *   child, after any flip); a flip reverses a containment's or dependency's links.
 */
export interface MappingReadings {
  kinds: MappingKindReading[];
  relations: MappingRelationReading[];
  /** Whether stored link order means something; absent: as the file says. */
  linkDirection?: "meaningful" | "arbitrary";
  /** Link fields left out of the Dataset. */
  hiddenLinkFields?: string[];
}

/** How a set of files becomes one Dataset (CONTEXT.md, Mapping). Plain JSON. */
export interface Mapping {
  version: 2;
  /** How many files it reads, in the order they were given. */
  fileCount: number;
  /** The kinds and where each comes from; empty when one node-link file is read as it is. */
  kinds: MappingKind[];
  relations: MappingRelation[];
  /** Relations whose source contains their target: they build a Hierarchy. */
  containment: string[];
  /** Which field fills each role once the files are one graph. */
  fields: NodeLinkFieldMapping;
  /** The corrections made to it; empty when inferred. */
  readings: MappingReadings;
}

const noReadings = (): MappingReadings => ({ kinds: [], relations: [] });

/** A Mapping saved before readings existed. */
export type MappingV1 = Omit<Mapping, "version" | "readings"> & { version: 1 };

/** Any saved Mapping, brought to the current version. */
export const upgradeMapping = (mapping: Mapping | MappingV1): Mapping =>
  mapping.version === 2 ? mapping : { ...mapping, version: 2, readings: noReadings() };

/** The relation a record's list of members builds: a Hierarchy. */
const CONTAINS = "contains";
/** The node field each node's kind is written to when files are combined. */
const KIND_FIELD = "kind";
/** Collection names that say nothing about their records; a named one wins. */
const GENERIC_NAMES = new Set(["nodes", "vertices", "items", "records", "entities", "elements", "data"]);
const JOIN_PERCENT = 90;
const REFERENCE_PERCENT = 80;
const REFERENCE_WORDS = new Set(["ref", "refs", "reference", "references", "parent", "parents", "owner"]);

/** A collection's records as read, with the rule that reads them. */
interface Collection {
  rule: MappingCollection;
  records: RawRecord[];
  /** Each record's id, parallel to `records`. */
  ids: string[];
  links?: { records: RawRecord[]; kindField: string | null };
}

/** A kind's records, merged across its collections, by id in first-seen order. */
interface Kind {
  name: string;
  records: Map<string, RawRecord>;
  collections: Collection[];
}

interface Reference {
  kind: Kind;
  field: string;
  target: Kind;
  relation: string;
  /** The field names the record's parent, so the link runs from the target to the record. */
  parent?: boolean;
}

const atLeast = (part: number, whole: number, percent: number): boolean => part * 100 >= whole * percent;

const linksKeyOf = (json: RawRecord): string | null =>
  Array.isArray(json.links) ? "links" : Array.isArray(json.edges) ? "edges" : null;

/** A list of records, or an object whose every value is a record (keyed by id). */
const recordsOf = (value: unknown): { records: RawRecord[]; keys: string[] | null } | null => {
  if (Array.isArray(value)) {
    const records = value.filter(isRecord);
    return records.length > 0 && atLeast(records.length, value.length, 90) ? { records, keys: null } : null;
  }
  if (!isRecord(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0 || !entries.every(([, entry]) => isRecord(entry))) return null;
  return { records: entries.map(([, entry]) => entry as RawRecord), keys: entries.map(([key]) => key) };
};

const idError = (reason: "no-match" | "no-unique"): NodeLinkParseError =>
  new NodeLinkParseError(
    reason === "no-match"
      ? "None of the node fields matches the links' source and target values, so the links can't be connected."
      : "None of the node fields has a different value on every node, so the nodes can't be told apart.",
  );

/** The type a record carries in a split collection's field, "" when it has none. */
const typeOf = (record: RawRecord, field: string): string => nonEmptyString(record[field])?.trim() ?? "";

/** A record is one of the split collection's kind; `value: ""` holds the records with no type. */
const matches = (record: RawRecord, where: MappingCollection["where"]): boolean =>
  where === undefined || typeOf(record, where.field) === where.value;

/** The records a list holds, when every item is one. */
const childRecords = (value: unknown): RawRecord[] | null =>
  Array.isArray(value) && value.length > 0 && value.every(isRecord) ? (value as RawRecord[]) : null;

/**
 * Records and every record nested in them through `field`, parents first, each list of nested
 * records turned into their ids so it reads as the members it holds.
 */
const flattenNested = (records: readonly RawRecord[], field: string, idField: string): RawRecord[] => {
  const out: RawRecord[] = [];
  const visit = (record: RawRecord) => {
    const children = childRecords(record[field]);
    if (!children) {
      out.push(record);
      return;
    }
    out.push({ ...record, [field]: children.flatMap((child) => toId(child[idField]) ?? []) });
    for (const child of children) visit(child);
  };
  for (const record of records) visit(record);
  return out;
};

/**
 * The field whose values nest more records of the collection's own shape: lists of records that
 * carry the collection's id field. The one holding the most nested records wins; `null` for none.
 */
const detectNested = (records: readonly RawRecord[], idField: string): string | null => {
  const counts = new Map<string, number>();
  for (const record of records) {
    for (const [field, value] of Object.entries(record)) {
      const children = childRecords(value);
      if (!children || field === idField) continue;
      const carrying = children.filter((child) => toId(child[idField]) !== null).length;
      if (!atLeast(carrying, children.length, JOIN_PERCENT)) continue;
      counts.set(field, (counts.get(field) ?? 0) + children.length);
    }
  }
  let best: string | null = null;
  for (const [field, count] of counts) if (best === null || count > counts.get(best)!) best = field;
  return best;
};

/** Words a type field's name ends with (`type`, `node_type`, `kind`). */
const TYPE_WORDS = new Set(["type", "kind"]);
/** A type field with more values than this is metadata, not kinds. */
const TYPE_MAX_VALUES = 12;

/**
 * The records' type field (#142): named for a type or kind, short text on 90% of them, with 2
 * to 12 values that repeat. `type` first, then `kind`, then fewer values; `null` for none.
 */
const detectTypeField = (records: readonly RawRecord[], idField: string): string | null => {
  const texts = new Map<string, { count: number; values: Set<string> }>();
  for (const record of records) {
    for (const [field, value] of Object.entries(record)) {
      const text = nonEmptyString(value)?.trim();
      if (field === idField || !text) continue;
      const words = nameWords(field);
      if (!TYPE_WORDS.has(words[words.length - 1] ?? "")) continue;
      const entry = texts.get(field) ?? { count: 0, values: new Set<string>() };
      entry.count += 1;
      entry.values.add(text);
      texts.set(field, entry);
    }
  }
  const rank = (field: string) => (field === "type" ? 0 : field === "kind" ? 1 : 2);
  const candidates = [...texts.entries()]
    .filter(
      ([, entry]) =>
        atLeast(entry.count, records.length, JOIN_PERCENT) &&
        entry.values.size >= 2 &&
        entry.values.size <= TYPE_MAX_VALUES &&
        entry.values.size < entry.count,
    )
    .sort(([a, x], [b, y]) => rank(a) - rank(b) || x.values.size - y.values.size || (a < b ? -1 : a > b ? 1 : 0));
  return candidates[0]?.[0] ?? null;
};

/** Read one collection from its file with its rule; `null` when the file does not have it. */
const readCollection = (json: unknown, rule: MappingCollection): Collection | null => {
  if (!isRecord(json)) return null;
  const value = json[rule.key];
  let records: RawRecord[];
  let ids: string[];
  if (rule.id.from === "key") {
    if (!isRecord(value)) return null;
    const entries = Object.entries(value).filter((entry): entry is [string, RawRecord] => isRecord(entry[1]));
    records = entries.map(([, record]) => record);
    ids = entries.map(([key]) => key);
  } else {
    if (!Array.isArray(value)) return null;
    const { field } = rule.id;
    const read = rule.nested ? flattenNested(value.filter(isRecord), rule.nested, field) : value.filter(isRecord);
    records = read.filter((record) => toId(record[field]) !== null && matches(record, rule.where));
    ids = records.map((record) => toId(record[field])!);
  }
  const linkList = rule.links ? json[rule.links.key] : undefined;
  return {
    rule,
    records,
    ids,
    ...(rule.links
      ? { links: { records: Array.isArray(linkList) ? linkList.filter(isRecord) : [], kindField: rule.links.kindField } }
      : {}),
  };
};

/**
 * The records one of a Mapping's collections reads from its file, as the read takes them: records
 * nested through `rule.nested` flattened into the collection (their lists become ids), only a split
 * collection's own type (trimmed text, "" for none), only records with a usable id; and its links
 * list, as the file holds it. `null` when the file does not have the collection. A view that says
 * what a file gave a Dataset (a Dataset's page, #205) counts with this, so it counts what the read
 * counted.
 */
export const readMappingCollection = (
  json: unknown,
  rule: MappingCollection,
): { records: RawRecord[]; links: RawRecord[] } | null => {
  const collection = readCollection(json, rule);
  return collection ? { records: collection.records, links: collection.links?.records ?? [] } : null;
};

/** Every collection a file holds, with the rule that reads it. */
const detectCollections = (json: unknown, file: number): Collection[] => {
  if (!isRecord(json)) return [];
  const found: Collection[] = [];
  const linksKey = linksKeyOf(json);
  const isNodeLink = Array.isArray(json.nodes) && linksKey !== null;
  if (isNodeLink) {
    const nodes = (json.nodes as unknown[]).filter(isRecord);
    const links = (json[linksKey] as unknown[]).filter(isRecord);
    const detection = detectIdField(nodes, links);
    if (detection.field === null) throw idError(detection.reason);
    const rule: MappingCollection = {
      file,
      key: "nodes",
      id: { from: "field", field: detection.field },
      links: { key: linksKey, kindField: detectEdgeKindField(links) },
    };
    found.push(readCollection(json, rule)!);
  }
  for (const [key, value] of Object.entries(json)) {
    if (isNodeLink && (key === "nodes" || key === "links" || key === "edges")) continue;
    const collection = recordsOf(value);
    if (!collection) continue;
    if (collection.keys) {
      found.push({ rule: { file, key, id: { from: "key" } }, records: collection.records, ids: collection.keys });
      continue;
    }
    const detection = detectIdField(collection.records, []);
    if (detection.field === null) continue;
    const { field } = detection;
    // Records nested in records, when all of them together still have one id each.
    const nestedField = detectNested(collection.records, field);
    const nested =
      nestedField !== null && detectIdField(flattenNested(collection.records, nestedField, field), []).field === field
        ? nestedField
        : null;
    const base: MappingCollection = { file, key, id: { from: "field", field }, ...(nested ? { nested } : {}) };
    const all = readCollection(json, base)!;
    const typeField = detectTypeField(all.records, field);
    if (typeField === null) {
      found.push(all);
      continue;
    }
    // Every type the records carry, and "" for those with none, so no record is left out.
    const types = [...new Set(all.records.map((record) => typeOf(record, typeField)))];
    for (const value of types) found.push(readCollection(json, { ...base, where: { field: typeField, value } })!);
  }
  return found;
};

/** The file's own name for the model: a root `filename`/`name`/`title`, or a lone record's. */
const graphNameOf = (json: unknown): string | null => {
  if (!isRecord(json)) return null;
  const named = (record: RawRecord) =>
    ["filename", "file_name", "name", "title"].map((key) => nonEmptyString(record[key])).find(Boolean);
  const own = named(json);
  if (own) return own.trim();
  for (const value of Object.values(json)) {
    if (isRecord(value) && !recordsOf(value)) {
      const name = named(value);
      if (name) return name.trim();
    }
  }
  return null;
};

/** `partGroups` -> "Part group", `assemblies` -> "Assembly", `boxes` -> "Box". */
const kindName = (collection: string): string => {
  const words = nameWords(collection);
  const last = words.pop() ?? "node";
  const single = last.endsWith("ies")
    ? `${last.slice(0, -3)}y`
    : /(sses|xes|ches|shes|zes)$/.test(last)
      ? last.slice(0, -2)
      : last.endsWith("s") && !last.endsWith("ss")
        ? last.slice(0, -1)
        : last;
  const text = [...words, single].join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Groups collections that describe the same records, by id overlap across files. */
const joinKinds = (collections: readonly Collection[]): Collection[][] => {
  const parent = collections.map((_, index) => index);
  const root = (index: number): number => (parent[index] === index ? index : (parent[index] = root(parent[index]!)));
  const idSets = collections.map((collection) => new Set(collection.ids));
  for (let a = 0; a < collections.length; a += 1) {
    for (let b = a + 1; b < collections.length; b += 1) {
      // One file's collections are different kinds; only another file can describe them again.
      if (collections[a]!.rule.file === collections[b]!.rule.file) continue;
      const [small, large] = idSets[a]!.size <= idSets[b]!.size ? [idSets[a]!, idSets[b]!] : [idSets[b]!, idSets[a]!];
      if (small.size === 0) continue;
      let shared = 0;
      for (const id of small) if (large.has(id)) shared += 1;
      if (atLeast(shared, small.size, JOIN_PERCENT)) parent[root(b)] = root(a);
    }
  }
  const groups = new Map<number, Collection[]>();
  collections.forEach((collection, index) => {
    const key = root(index);
    groups.set(key, [...(groups.get(key) ?? []), collection]);
  });
  return [...groups.values()];
};

/** One kind's records, merged across its collections: the first value of each field wins. */
const kindFrom = (name: string, collections: readonly Collection[]): Kind => {
  const records = new Map<string, RawRecord>();
  for (const collection of collections) {
    collection.records.forEach((record, index) => {
      const id = collection.ids[index]!;
      const merged = records.get(id) ?? {};
      for (const [field, value] of Object.entries(record)) {
        if (merged[field] === undefined || merged[field] === null) merged[field] = value;
      }
      records.set(id, merged);
    });
  }
  return { name, records, collections: [...collections] };
};

/** Files dropped together that describe the same records, so they import as one graph. */
export const canJoinGraphFiles = (files: readonly GraphFile[]): boolean => {
  if (files.length < 2) return false;
  let collections: Collection[];
  try {
    collections = files.flatMap((file, index) => detectCollections(file.json, index));
  } catch {
    return false;
  }
  return joinKinds(collections).some((kind) => new Set(kind.map((collection) => collection.rule.file)).size > 1);
};

const nameSaysReference = (field: string): boolean => {
  const words = nameWords(field);
  const last = words[words.length - 1];
  return last === "id" || last === "ids" || words.some((word) => REFERENCE_WORDS.has(word));
};

/** The kinds each collection split by its type field became, by collection; only splits into two or more. */
const splitFamilies = (kinds: readonly Kind[]): Kind[][] => {
  const byCollection = new Map<string, Kind[]>();
  for (const kind of kinds) {
    const split = kind.collections.find((collection) => collection.rule.where)?.rule;
    if (!split) continue;
    const key = JSON.stringify([split.file, split.key]);
    byCollection.set(key, [...(byCollection.get(key) ?? []), kind]);
  }
  return [...byCollection.values()].filter((family) => family.length > 1);
};

/**
 * The kinds of one split collection that a field's ids point at together: 80% of them land in
 * the family's kinds, and each kind that gets one is a target. `null` when no family holds them.
 */
const siblingTargets = (
  kind: Kind,
  items: readonly { id: string; own: boolean }[],
  idSets: ReadonlyMap<Kind, ReadonlySet<string>>,
  families: readonly Kind[][],
): { targets: Kind[]; pointed: string[] } | null => {
  for (const family of families) {
    const pointed = items.filter((item) => !family.includes(kind) || !item.own).map((item) => item.id);
    const targets = family.filter((member) => pointed.some((id) => idSets.get(member)!.has(id)));
    const hits = pointed.filter((id) => targets.some((member) => idSets.get(member)!.has(id))).length;
    if (targets.length > 0 && pointed.length > 0 && atLeast(hits, pointed.length, REFERENCE_PERCENT)) {
      return { targets, pointed };
    }
  }
  return null;
};

/** Fields of each kind that point at another record (or several), and the relation each makes. */
const findReferences = (kinds: readonly Kind[]): Reference[] => {
  const idSets = new Map(kinds.map((kind) => [kind, new Set(kind.records.keys())]));
  const families = splitFamilies(kinds);
  const references: Reference[] = [];
  for (const kind of kinds) {
    const fields = new Set([...kind.records.values()].flatMap((record) => Object.keys(record)));
    for (const field of fields) {
      let isList = false;
      let numeric = false;
      let ownIds = 0;
      let carriers = 0;
      let points = 0;
      let fractional = false;
      /** Every id-like item, and whether it is the carrying record's own id. */
      const items: { id: string; own: boolean }[] = [];
      for (const [id, record] of kind.records) {
        const value = record[field];
        if (value === undefined || value === null) continue;
        carriers += 1;
        const values = Array.isArray(value) ? value : [value];
        if (Array.isArray(value)) {
          isList = true;
          if ((value.length === 2 || value.length === 3) && value.every((item) => typeof item === "number")) points += 1;
        }
        for (const item of values) {
          if (typeof item === "number" && !Number.isInteger(item)) fractional = true;
          const itemId = toId(item);
          if (itemId === null || (typeof item === "number" && !Number.isInteger(item))) continue;
          if (typeof item === "number") numeric = true;
          if (itemId === id) ownIds += 1;
          items.push({ id: itemId, own: itemId === id });
        }
      }
      // A field that holds each record's own id is its id, not a reference; nor is a point
      // (`center: [0, 1, 0]`) whose whole numbers happen to match some indices.
      if (items.length === 0 || atLeast(ownIds, carriers, JOIN_PERCENT)) continue;
      if (points === carriers && (fractional || positionLike(field))) continue;
      if (!isList && numeric && !nameSaysReference(field)) continue;
      let best: { target: Kind; hits: number; pointed: string[] } | null = null;
      for (const target of kinds) {
        const ids = idSets.get(target)!;
        // A record pointing at itself says nothing about its own kind's other records.
        const pointed = items.filter((item) => target !== kind || !item.own).map((item) => item.id);
        const hits = pointed.filter((item) => ids.has(item)).length;
        if (pointed.length > 0 && atLeast(hits, pointed.length, REFERENCE_PERCENT) && hits > (best?.hits ?? 0)) {
          best = { target, hits, pointed };
        }
      }
      // No one kind holds what it points at: the kinds one collection was split into by type
      // may hold it together (a folder's children, some folders and some files).
      const found = best
        ? { targets: [best.target], pointed: best.pointed }
        : siblingTargets(kind, items, idSets, families);
      if (!found) continue;
      // A list that names each record at most once holds members: a tree, so `contains`.
      const tree = isList && new Set(found.pointed).size === found.pointed.length;
      // A single id naming the record's parent is the same tree, told from the other end.
      const parent = !isList && nameWords(field).includes("parent");
      for (const target of found.targets) {
        references.push({
          kind,
          field,
          target,
          relation: tree || parent ? CONTAINS : field,
          ...(parent ? { parent: true } : {}),
        });
      }
    }
  }
  return references;
};

/** The files' kinds, relations and links as one node-link graph, each node carrying its kind. */
const combine = (files: readonly GraphFile[], kinds: readonly Kind[], references: readonly Reference[]) => {
  // Ids stay as the files give them unless two kinds share one; then every id says its kind.
  const seen = new Map<string, Kind>();
  let collide = false;
  for (const kind of kinds) {
    for (const id of kind.records.keys()) {
      if (seen.has(id) && seen.get(id) !== kind) collide = true;
      seen.set(id, kind);
    }
  }
  const keyOf = (kind: Kind, id: string): string =>
    collide ? `${kind.name.toLowerCase().replace(/\s+/g, "-")}:${id}` : id;

  const referenceFields = new Map<Kind, Set<string>>();
  for (const reference of references) {
    referenceFields.set(reference.kind, (referenceFields.get(reference.kind) ?? new Set()).add(reference.field));
  }

  const nodes: RawRecord[] = [];
  const links: RawRecord[] = [];
  for (const kind of kinds) {
    const skip = new Set(referenceFields.get(kind));
    // A kind split off by its type field says so as its kind.
    for (const collection of kind.collections) if (collection.rule.where) skip.add(collection.rule.where.field);
    for (const [id, record] of kind.records) {
      const node: RawRecord = { id: keyOf(kind, id), [KIND_FIELD]: kind.name };
      for (const [field, value] of Object.entries(record)) {
        if (!skip.has(field) && field !== "id" && field !== KIND_FIELD) node[field] = value;
      }
      nodes.push(node);
    }
  }
  for (const reference of references) {
    for (const [id, record] of reference.kind.records) {
      const value = record[reference.field];
      for (const item of Array.isArray(value) ? value : [value]) {
        const target = toId(item);
        if (target === null || !reference.target.records.has(target)) continue;
        if (reference.target === reference.kind && target === id) continue;
        const own = keyOf(reference.kind, id);
        const other = keyOf(reference.target, target);
        links.push({
          source: reference.parent ? other : own,
          target: reference.parent ? own : other,
          relation: reference.relation,
        });
      }
    }
  }
  for (const kind of kinds) {
    for (const collection of kind.collections) {
      if (!collection.links) continue;
      const { kindField } = collection.links;
      for (const record of collection.links.records) {
        const { source, target } = linkEnds(record);
        const link: RawRecord = {};
        for (const [field, value] of Object.entries(record)) {
          if (field !== "source" && field !== "target" && field !== "_src" && field !== "_tgt") link[field] = value;
        }
        link.source = source !== null && kind.records.has(source) ? keyOf(kind, source) : source;
        link.target = target !== null && kind.records.has(target) ? keyOf(kind, target) : target;
        const relation = kindField === null ? undefined : nonEmptyString(record[kindField]);
        if (relation !== undefined && link.relation === undefined) link.relation = relation;
        links.push(link);
      }
    }
  }
  const name = files.map((file) => graphNameOf(file.json)).find((found) => found !== null) ?? null;
  return { ...(name ? { filename: name } : {}), nodes, links };
};

/**
 * A kind's name, and a fuller one should another kind have the same: a kind split off by its type
 * field is named as the field says (`internal`, or `internal person` beside another `internal`);
 * records with no type, and any other kind, after the collection (`partGroups` -> "Part group").
 */
const kindNames = (group: readonly Collection[]): { name: string; full: string } => {
  const named = group.find((collection) => !GENERIC_NAMES.has(collection.rule.key.toLowerCase())) ?? group[0]!;
  const collection = kindName(named.rule.key);
  const typed = group.find((entry) => entry.rule.where)?.rule;
  const value = typed?.where?.value;
  if (!typed || !value) return { name: collection, full: collection };
  return { name: value, full: `${value} ${kindName(typed.key).toLowerCase()}` };
};

/** Each kind's name, made unique: a fuller name where two share one, then a number. */
const uniqueNames = (names: readonly { name: string; full: string }[]): string[] => {
  const count = (list: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const name of list) counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  };
  const short = count(names.map((entry) => entry.name));
  const chosen = names.map((entry) => (short.get(entry.name)! > 1 ? entry.full : entry.name));
  const seen = new Map<string, number>();
  const repeated = count(chosen);
  return chosen.map((name) => {
    if (repeated.get(name)! === 1) return name;
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    return nth === 1 ? name : `${name} ${nth}`;
  });
};

/**
 * Where records' places come from when two files or more place them (#189): a CAD export places
 * every part at its `center_world`, and its metadata places all but the parts made of several
 * meshes at their `center`. Each file's own place is the first that varies among the combined
 * nodes' places that come from it; the one that places the most records is read first (the first
 * file's on a tie), and the others fill in, in that order. `null` when the places come from one
 * file or none, so such files read as they always have.
 */
const placesAcrossFiles = (
  nodes: readonly RawRecord[],
  kinds: readonly Kind[],
): Pick<NodeLinkFieldMapping, "position" | "positionFillIns"> | null => {
  /** The first file whose records carry a field. */
  const fileOf = (field: string): number => {
    let first = Number.POSITIVE_INFINITY;
    for (const kind of kinds) {
      for (const { rule, records } of kind.collections) {
        if (rule.file >= first) continue;
        if (records.some((record) => record[field] !== undefined && record[field] !== null)) first = rule.file;
      }
    }
    return first;
  };
  const byFile = new Map<number, { name: string; placed: number; file: number }>();
  for (const candidate of positionCandidates(nodes, (record) => nonEmptyString(record[KIND_FIELD]))) {
    if (!candidate.varies) continue;
    const file = fileOf(candidate.source.fields[0]!);
    if (!byFile.has(file)) byFile.set(file, { name: candidate.source.name, placed: candidate.placed, file });
  }
  if (byFile.size < 2) return null;
  const [first, ...rest] = [...byFile.values()].sort((a, b) => b.placed - a.placed || a.file - b.file);
  return { position: first!.name, positionFillIns: rest.map((place) => place.name) };
};

/**
 * Work out how to read these files together, as a Mapping. Throws {@link NodeLinkParseError}
 * with a message for people when nothing in the files is a graph.
 */
export const inferMapping = (files: readonly GraphFile[]): Mapping => {
  const collections = files.flatMap((file, index) => detectCollections(file.json, index));
  const onlyNodeLink = files.length === 1 && collections.length === 1 && collections[0]!.links !== undefined;
  if (onlyNodeLink || collections.length === 0) {
    // One node-link file, or nothing to read: the node-link reader's fields, and its errors.
    const fields = detectNodeLinkFields(files[0]?.json);
    return {
      version: 2,
      fileCount: files.length,
      kinds: [],
      relations: [],
      containment: [],
      fields,
      readings: noReadings(),
    };
  }
  const groups = joinKinds(collections);
  const names = uniqueNames(groups.map(kindNames));
  const kinds = groups.map((group, index) => kindFrom(names[index]!, group));
  const references = findReferences(kinds);
  const containment = references.some((reference) => reference.relation === CONTAINS) ? [CONTAINS] : [];
  const combined = combine(files, kinds, references);
  const detected = detectNodeLinkFields(combined, {
    kindField: KIND_FIELD,
    containmentRelations: containment,
  });
  const places = placesAcrossFiles(combined.nodes, kinds);
  const fields = places ? { ...detected, ...places } : detected;
  return {
    version: 2,
    fileCount: files.length,
    kinds: kinds.map((kind) => ({ name: kind.name, collections: kind.collections.map((collection) => collection.rule) })),
    relations: references.map((reference) => ({
      kind: reference.kind.name,
      field: reference.field,
      target: reference.target.name,
      name: reference.relation,
      ...(reference.parent ? { parent: true as const } : {}),
    })),
    containment,
    fields,
    readings: noReadings(),
  };
};

/**
 * Read files with a Mapping, inferred just now or saved from before (any version), into one
 * graph: payload, field roles, Blueprint and stats, with the Mapping's corrections applied.
 * Throws {@link NodeLinkParseError} when the files hold no graph.
 */
export const applyMapping = (saved: Mapping | MappingV1, files: readonly GraphFile[]): NodeLinkParseResult => {
  const mapping = upgradeMapping(saved);
  const { readings } = mapping;
  if (mapping.kinds.length === 0) return readNodeLink(files[0]?.json, mapping.fields, { readings });
  const kinds = mapping.kinds.map((kind) =>
    kindFrom(
      kind.name,
      kind.collections.flatMap((rule) => readCollection(files[rule.file]?.json, rule) ?? []),
    ),
  );
  const byName = new Map(kinds.map((kind) => [kind.name, kind]));
  const references = mapping.relations.flatMap((relation) => {
    const kind = byName.get(relation.kind);
    const target = byName.get(relation.target);
    return kind && target
      ? [{ kind, field: relation.field, target, relation: relation.name, parent: relation.parent === true }]
      : [];
  });
  return readNodeLink(combine(files, kinds, references), mapping.fields, {
    containmentRelations: mapping.containment,
    readings,
  });
};

/**
 * The Mapping with its places fitted to these files (#189). A Mapping whose position has fill-ins
 * may name places its files don't all have: the CAD liaison ready mapping reads an export's
 * `center_world`, or an older export's `centroid`, else the metadata's `center`. Fitted, it names
 * only the ones the records it reads carry, in the same order, so it says where these files'
 * places come from and reads them as their inferred Mapping would. Any other Mapping comes back
 * as it is.
 */
export const fitPlaces = (mapping: Mapping, files: readonly GraphFile[]): Mapping => {
  const fillIns = mapping.fields.positionFillIns ?? [];
  const { position } = mapping.fields;
  if (position === null || fillIns.length === 0) return mapping;
  const carried = new Set<string>();
  const note = (records: readonly RawRecord[]) => {
    for (const record of records) {
      for (const [field, value] of Object.entries(record)) if (value !== undefined && value !== null) carried.add(field);
    }
  };
  if (mapping.kinds.length === 0) {
    const json = files[0]?.json;
    note(isRecord(json) && Array.isArray(json.nodes) ? json.nodes.filter(isRecord) : []);
  } else {
    for (const kind of mapping.kinds) {
      for (const rule of kind.collections) note(readCollection(files[rule.file]?.json, rule)?.records ?? []);
    }
  }
  const [first = null, ...rest] = [position, ...fillIns].filter((name) =>
    positionSourceNamed(name).fields.every((field) => carried.has(field)),
  );
  if (first === position && rest.length === fillIns.length) return mapping;
  const { positionFillIns: _fillIns, ...fields } = mapping.fields;
  return { ...mapping, fields: { ...fields, position: first, ...(rest.length > 0 ? { positionFillIns: rest } : {}) } };
};

const samePlaces = (a: NodeLinkFieldMapping, b: NodeLinkFieldMapping): boolean =>
  JSON.stringify(mappedPlaces(a)) === JSON.stringify(mappedPlaces(b));

/**
 * A Dataset's Mapping as it is saved for later drops (#189), given the Mapping its files were
 * read with. The Dataset's own names only the places its files had (`fitPlaces`): saved as it
 * stands from a lean export and its metadata, it would read `center` alone ever after, and place
 * 54 of a full export's 59 parts. Saved, it names every place the Mapping it was read with does,
 * and each drop fits them to its own files when it is read. It comes back as it is when its
 * places are not that Mapping's fitted to these files, and when a reading gives a kind's position
 * another role: that says no place, and must not turn into a fill-in's place on fuller files.
 */
export const unfitPlaces = (mapping: Mapping, readWith: Mapping, files: readonly GraphFile[]): Mapping => {
  if (samePlaces(mapping.fields, readWith.fields)) return mapping;
  if (!samePlaces(mapping.fields, fitPlaces(readWith, files).fields)) return mapping;
  const { position } = mapping.fields;
  if (position !== null && mapping.readings.kinds.some((reading) => kindPlaces(mapping.fields, reading).length === 0)) {
    return mapping;
  }
  const { positionFillIns: _fitted, ...fields } = mapping.fields;
  const fillIns = readWith.fields.positionFillIns ?? [];
  return {
    ...mapping,
    fields: { ...fields, position: readWith.fields.position, ...(fillIns.length > 0 ? { positionFillIns: [...fillIns] } : {}) },
  };
};

/**
 * Parse one or more JSON files into one graph: infer their Mapping, then apply it. Throws
 * {@link NodeLinkParseError} with a message for people when nothing in the files is a graph.
 */
export const parseGraphFiles = (files: readonly GraphFile[]): NodeLinkParseResult =>
  applyMapping(inferMapping(files), files);
