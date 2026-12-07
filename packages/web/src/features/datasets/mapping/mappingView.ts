import {
  applyMapping,
  mappingFieldRoles,
  type Blueprint,
  type BlueprintSummary,
  type FieldProfile,
  type FieldType,
  type GraphFile,
  type Mapping,
  type MappingFieldRole,
  type MappingKindReading,
  type ParentEnd,
  type RelationCharacter,
} from "@semantra/core";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";

/**
 * The Mapping panel's view of an imported Dataset (#144, variant D of #143): its kinds, where
 * each comes from, each field's role, and its relations with what they mean, read from the
 * Dataset as it is now (`dataset.fileMapping`, and the Blueprint and payload it was read into),
 * each compared with `initial` (the Mapping a Reset goes back to) to mark what a correction
 * changed. Pure: the panel and the Blueprint lens's dock render from it.
 *
 * Kinds and relations are keyed as the files name them, the key a Mapping's readings use; a
 * field is keyed by the field it is read from (`center`, though the Dataset stores it as
 * `position`).
 */

/** The ten roles, in the order the panel lists them. */
export const ROLE_ORDER: readonly MappingFieldRole[] = [
  "name",
  "group",
  "place",
  "measure",
  "path",
  "description",
  "reference",
  "id",
  "keep",
  "hide",
];

export const ROLE_WORDS: Record<MappingFieldRole, string> = {
  name: "Name",
  group: "Group by",
  place: "Place",
  measure: "Measure",
  path: "Folder path",
  description: "Description",
  reference: "Points at",
  id: "Id",
  keep: "Just keep",
  hide: "Hide",
};

/** The four meanings, in the order the panel offers them. */
export const MEANING_ORDER: readonly RelationCharacter[] = ["containment", "dependency", "similarity", "unknown"];

export const MEANING_WORDS: Record<RelationCharacter, string> = {
  containment: "contains",
  dependency: "depends on",
  similarity: "is like",
  unknown: "links",
};

/** The view's own words: one message each, with named slots. */
export const VIEW_WORDS = {
  /** A kind for nodes the files give no kind. */
  unnamedKind: "Node",
  /** A relation for links the files give no kind. */
  unnamedRelation: "link",
  /** How a collection's records are told apart. */
  byKey: "by key",
  byField: "by {field}",
  /** Which of a single file's nodes are a kind. */
  whereKind: "where {field} is “{value}”",
  whereNoKind: "where {field} is empty",
  allNodes: "all of them",
  /** Where a relation was read from. */
  viaField: "{field} in {kind}",
  viaLinks: "{links} where {field} is “{value}”",
  viaAllLinks: "all {links}",
} as const;

export interface ViewField {
  name: string;
  /** The file's own field name when the import stores it under another (`center` for `position`). */
  shown: string;
  type: FieldType;
  distinct: number;
  role: MappingFieldRole;
  /** The role before any correction, to mark the chip. */
  initialRole: MappingFieldRole;
  /**
   * The role it has with no reading for it: the first guess, from the files read without any
   * correction. An edit drops a reading equal to it. `null` when that read has no such field.
   */
  guess: MappingFieldRole | null;
  samples: unknown[];
}

export interface ViewKind {
  /** The kind as the files name it; the key readings use. */
  key: string;
  name: string;
  count: number;
  sources: { file: string; key: string; how: string }[];
  /** The field its sources are matched on, when it comes from more than one; `null` when by key only. */
  matchedOn: string | null;
  fields: ViewField[]; // sorted by role order
  /** null when no name has a `^`; otherwise whether names are cut. */
  cut: boolean | null;
  /** `cut` before any correction, to mark the chip. */
  initialCut: boolean | null;
  /**
   * Whether the files suggest cutting its names with no cut reading (its Name as it is now); an
   * edit drops a cut reading equal to it. `null` when no name has a `^`.
   */
  guessCut: boolean | null;
  renamed: boolean;
}

export interface ViewRelation {
  key: string;
  name: string;
  count: number;
  meaning: RelationCharacter;
  initialMeaning: RelationCharacter;
  /**
   * What the files suggest it means with no meaning or flip reading (under its name as it is now,
   * which can say "similar"); an edit drops a meaning equal to it. `null` when that read lacks it.
   */
  guess: RelationCharacter | null;
  flipped: boolean;
  /** `flipped` before any correction, to mark the chip. */
  initialFlipped: boolean;
  /** Kind to kind, by kind key, after any flip. */
  pairs: { from: string; to: string; count: number }[];
  /** Where it was read from, in words: "parts in Part group" or "edges where contact_type is “interference”". */
  via: string;
  renamed: boolean;
}

export interface MappingView {
  title: string;
  fileCount: number;
  nodeCount: number;
  linkCount: number;
  placedCount: number;
  kinds: ViewKind[];
  relations: ViewRelation[];
  /** Fields left out because they hold lists of lists. */
  leftOut: string[];
  changeCount: number;
}

/**
 * What the relation map draws: kinds, and the relations between them with what each means. A
 * `MappingView` is one, counts and all. A Blueprint summary's (`summaryView`) has no counts: its
 * kinds are drawn at one size and its arrows' chips say only their names.
 */
export interface MapView {
  title: string;
  kinds: readonly { key: string; name: string; count?: number }[];
  relations: readonly {
    key: string;
    name: string;
    meaning: RelationCharacter;
    /**
     * On a containment, when known: which end of its pairs is the parent. The arrow is drawn the
     * way the links run either way; the words say it from the parent ("Manager contains Employee").
     */
    parentEnd?: ParentEnd;
    /** Kind to kind, by kind key. */
    pairs: readonly { from: string; to: string; count?: number }[];
  }[];
}

/** A node as a read gives it: the Dataset's scene-ready payload, or a parse result's. */
interface ReadNode {
  id?: string | null;
  label?: string | null;
  type?: string | null;
  properties?: Record<string, unknown> | null;
}

interface KindRead {
  /** The name it is shown under ("" for nodes without a kind). */
  name: string;
  count: number;
  profiles: ReadonlyMap<string, FieldProfile>;
  /** Its nodes in file order; for the Dataset's own read, made as they are read (#268), so a sample reads a few. */
  nodes: Iterable<ReadNode>;
}

interface RelationRead {
  name: string;
  count: number;
  meaning: RelationCharacter;
  flipped: boolean;
  pairs: { from: string; to: string; count: number }[];
}

/** Files read with one Mapping, keyed as the files name kinds and relations. */
interface Read {
  mapping: Mapping;
  kinds: ReadonlyMap<string, KindRead>;
  relations: ReadonlyMap<string, RelationRead>;
  /** Each kind's field roles (`mappingFieldRoles`): readings over first guesses. */
  roles: Record<string, Record<string, MappingFieldRole>>;
}

const fill = (template: string, slots: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (slot, name: string) => slots[name] ?? slot);

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

const kindReading = (mapping: Mapping, key: string): MappingKindReading | undefined =>
  mapping.readings.kinds.find((reading) => reading.kind === key);

/** From the name a renamed kind or relation is shown under back to its key. */
const keyByName = (renamed: readonly (readonly [key: string, rename: string | undefined])[]) => {
  const keys = new Map<string, string>();
  for (const [key, rename] of renamed) if (rename !== undefined) keys.set(rename, key);
  return (name: string): string => keys.get(name) ?? name;
};

/**
 * A Dataset's nodes of one kind key, from its compact index (#268): read as they are iterated, never
 * all made, so a sample of a 300,000-node Dataset reads a handful.
 */
function* indexedNodesOf(
  compact: ImportedDataset["index"]["compact"],
  kindKey: (name: string) => string,
  key: string,
): Generator<ReadNode> {
  for (let node = 0; node < compact.nodeCount; node += 1) {
    const kind = compact.fieldValue(node, "kind");
    if (kindKey(typeof kind === "string" ? kind : "") === key) yield compact.peek(node);
  }
}

const readOf = (
  mapping: Mapping,
  blueprint: Blueprint,
  nodes: readonly ReadNode[] | ImportedDataset["index"]["compact"],
): Read => {
  const kindKey = keyByName(mapping.readings.kinds.map((reading) => [reading.kind, reading.rename] as const));
  const relationKey = keyByName(mapping.readings.relations.map((reading) => [reading.relation, reading.rename] as const));
  const nodesByKind = new Map<string, Iterable<ReadNode>>();
  if (Array.isArray(nodes)) {
    for (const node of nodes as readonly ReadNode[]) {
      const key = kindKey(node.type ?? "");
      const list = nodesByKind.get(key) as ReadNode[] | undefined;
      if (list) list.push(node);
      else nodesByKind.set(key, [node]);
    }
  }
  const compact = Array.isArray(nodes) ? null : (nodes as ImportedDataset["index"]["compact"]);
  const kinds = new Map<string, KindRead>();
  for (const kind of blueprint.kinds) {
    const key = kindKey(kind.name);
    kinds.set(key, {
      name: kind.name,
      count: kind.count,
      profiles: new Map(kind.fields.map((profile) => [profile.name, profile])),
      nodes: compact ? { [Symbol.iterator]: () => indexedNodesOf(compact, kindKey, key) } : (nodesByKind.get(key) ?? []),
    });
  }
  const relations = new Map<string, RelationRead>();
  for (const relation of blueprint.relations) {
    const key = relationKey(relation.name);
    const meaning = relation.character;
    const flipped = mapping.readings.relations.find((reading) => reading.relation === key)?.flipped === true;
    relations.set(key, {
      name: relation.name,
      count: relation.count,
      meaning,
      // A flip counts only on a containment or a dependency; on any other meaning it is ignored.
      flipped: flipped && (meaning === "containment" || meaning === "dependency"),
      pairs: relation.pairs.map((pair) => ({ from: kindKey(pair.from), to: kindKey(pair.to), count: pair.count })),
    });
  }
  return { mapping, kinds, relations, roles: mappingFieldRoles(mapping, blueprint) };
};

/** Reads of a Dataset's files with other Mappings, by the files and the Mapping, so a view recomputes cheaply. */
const readCache = new WeakMap<readonly GraphFile[], Map<string, Read | null>>();

/** The Dataset's files read with another Mapping (`key` is its JSON); `null` when it does not fit them. */
const readWith = (files: readonly GraphFile[], mapping: Mapping, key: string): Read | null => {
  let reads = readCache.get(files);
  if (!reads) {
    reads = new Map();
    readCache.set(files, reads);
  }
  if (!reads.has(key)) {
    let read: Read | null;
    try {
      const parsed = applyMapping(mapping, files);
      read = readOf(mapping, parsed.blueprint, parsed.payload.nodes);
    } catch {
      read = null;
    }
    reads.set(key, read);
  }
  return reads.get(key) ?? null;
};

/** The field a kind's Place is read from in a read: the readings' Place, else the Mapping's. */
const placeOf = (mapping: Mapping, key: string): string =>
  Object.entries(kindReading(mapping, key)?.roles ?? {}).find(([, role]) => role === "place")?.[0] ??
  mapping.fields.position ??
  "position";

/** A field's profile in one read, under the name the read stores it (`position` for the Place). */
const profileIn = (read: Read, key: string, field: string) => {
  const kind = read.kinds.get(key);
  if (!kind) return null;
  const position = field === placeOf(read.mapping, key) ? kind.profiles.get("position") : undefined;
  if (position) return { name: "position", profile: position, kind };
  const profile = kind.profiles.get(field);
  return profile ? { name: field, profile, kind } : null;
};

/** A node's value for a field: its property, else what the node is read by (its label, id or kind). */
const valueOf = (read: Read, node: ReadNode, name: string, role: MappingFieldRole | undefined): unknown => {
  const own = node.properties?.[name];
  if (own !== undefined && own !== null) return own;
  if (role === "name") return node.label;
  if (name === read.mapping.fields.id) return node.properties?.externalId ?? node.id;
  if (name === read.mapping.fields.kind) return node.type;
  return undefined;
};

const SAMPLE_COUNT = 3;

/** Up to three different values of a field, in node order. */
const samplesOf = (read: Read, nodes: Iterable<ReadNode>, name: string, role: MappingFieldRole | undefined) => {
  const samples: unknown[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    const value = valueOf(read, node, name, role);
    if (value === undefined || value === null || value === "") continue;
    const key = JSON.stringify(value);
    if (seen.has(key)) continue;
    seen.add(key);
    samples.push(value);
    if (samples.length === SAMPLE_COUNT) break;
  }
  return samples;
};

/** Whether a kind's names are cut at `^`; `null` when it has no Name or no name has a `^`. */
const cutIn = (read: Read | null, key: string): boolean | null => {
  const kind = read?.kinds.get(key);
  const roles = read?.roles[key] ?? {};
  const nameField = Object.keys(roles).find((field) => roles[field] === "name");
  if (!kind || nameField === undefined) return null;
  let caret = false;
  for (const node of kind.nodes) {
    // A cut name keeps its whole text in the field; an uncut one is the label itself.
    const own = node.properties?.[nameField];
    const whole = typeof own === "string" ? own : node.label;
    if (typeof whole !== "string" || !whole.includes("^")) continue;
    caret = true;
    if (node.label !== whole) return true;
  }
  return caret ? false : null;
};

const kindName = (name: string): string => name || VIEW_WORDS.unnamedKind;
const relationName = (name: string): string => name || VIEW_WORDS.unnamedRelation;

const sourcesOf = (dataset: ImportedDataset, mapping: Mapping, key: string): ViewKind["sources"] => {
  const fileName = (file: number) => dataset.files[file]?.name ?? "";
  const kind = mapping.kinds.find((entry) => entry.name === key);
  if (!kind) {
    // One node-link file: its kinds are read from the nodes' kind field.
    const field = mapping.fields.kind;
    const how =
      field === null
        ? VIEW_WORDS.allNodes
        : key === ""
          ? fill(VIEW_WORDS.whereNoKind, { field })
          : fill(VIEW_WORDS.whereKind, { field, value: key });
    return [{ file: fileName(0), key: "nodes", how }];
  }
  return kind.collections.map((collection) => ({
    file: fileName(collection.file),
    key: collection.key,
    how: collection.id.from === "key" ? VIEW_WORDS.byKey : fill(VIEW_WORDS.byField, { field: collection.id.field }),
  }));
};

const matchedOnOf = (mapping: Mapping, key: string): string | null => {
  const collections = mapping.kinds.find((entry) => entry.name === key)?.collections ?? [];
  if (collections.length < 2) return null;
  for (const collection of collections) if (collection.id.from === "field") return collection.id.field;
  return null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Where a relation was read from: the fields that list other records, or the links' kind field. */
const viaOf = (dataset: ImportedDataset, current: Read, key: string): string => {
  const { mapping } = current;
  // A field pointing at several kinds of one split collection is one relation per kind: say it once.
  const fields = mapping.relations
    .filter((relation) => relation.name === key)
    .filter((relation, index, all) => all.findIndex((other) => other.kind === relation.kind && other.field === relation.field) === index);
  if (fields.length > 0) {
    return listFormat.format(
      fields.map((relation) =>
        fill(VIEW_WORDS.viaField, {
          field: relation.field,
          kind: kindName(current.kinds.get(relation.kind)?.name ?? relation.kind),
        }),
      ),
    );
  }
  const linked = mapping.kinds.flatMap((kind) => kind.collections).find((collection) => collection.links)?.links;
  const json = dataset.files[0]?.json;
  const links = linked?.key ?? (isRecord(json) && Array.isArray(json.edges) && !Array.isArray(json.links) ? "edges" : "links");
  const field = linked ? linked.kindField : mapping.fields.edgeKind;
  return field === null || key === ""
    ? fill(VIEW_WORDS.viaAllLinks, { links })
    : fill(VIEW_WORDS.viaLinks, { links, field, value: key });
};

const roleRank = (role: MappingFieldRole): number => ROLE_ORDER.indexOf(role);

/**
 * The Mapping panel's view of an imported Dataset as it is now, with what changed since
 * `initial` (the Mapping a Reset re-reads with; usually `inferMapping(dataset.files)`).
 */
export const mappingView = (dataset: ImportedDataset, initial: Mapping): MappingView => {
  const mapping = dataset.fileMapping;
  const current = readOf(mapping, dataset.blueprint, dataset.index.compact);
  const currentKey = JSON.stringify(mapping);
  // The Dataset's own read when the Mapping is the same, else a cached read of its files.
  const readFor = (other: Mapping): Read | null => {
    const key = JSON.stringify(other);
    return key === currentKey ? current : readWith(dataset.files, other, key);
  };
  const before = readFor(initial);
  /**
   * The files read without any correction: the first guesses. With no corrections it is the
   * Dataset's own read, and with `initial` inferred it is the same cached read as `before`.
   */
  let plainRead: Read | null | undefined;
  const plain = (): Read | null => (plainRead ??= readFor({ ...mapping, readings: { kinds: [], relations: [] } }));
  /**
   * The files read with every correction but the meanings, flips and cuts: what a relation means
   * or whether names are cut when no reading says, given the names and roles as they are now.
   * With none of those corrections it is the Dataset's own read.
   */
  const unsaid = readFor({
    ...mapping,
    readings: {
      ...mapping.readings,
      kinds: mapping.readings.kinds
        .map(({ cutAtCaret: _cut, ...reading }) => reading)
        .filter((reading) => reading.rename !== undefined || Object.keys(reading.roles).length > 0),
      relations: mapping.readings.relations
        .map(({ meaning: _meaning, flipped: _flipped, ...reading }) => reading)
        .filter((reading) => reading.rename !== undefined),
    },
  });
  /**
   * The read that profiles a field: the Dataset's own, else the one before any correction, else
   * (for a field hidden now and before) the files read as the data suggests.
   */
  const profiled = (key: string, field: string) => {
    for (const read of [current, before, plain()]) {
      const found = read && profileIn(read, key, field);
      if (read && found) return { read, found };
    }
    return null;
  };
  const joinedBy = mapping.kinds.length > 0 ? mapping.fields.kind : null;

  const kinds: ViewKind[] = [...current.kinds].map(([key, kind]) => {
    const roles = current.roles[key] ?? {};
    const initialRoles = before?.roles[key] ?? roles;
    const fields: ViewField[] = [];
    for (const [field, role] of Object.entries(roles)) {
      // The kind field the files are joined by is the kind itself.
      if (field === joinedBy) continue;
      const source = profiled(key, field);
      // A reading for a field the files don't have.
      if (!source) continue;
      const { read, found } = source;
      fields.push({
        name: found.name,
        shown: field,
        type: found.profile.type,
        distinct: found.profile.distinct,
        role,
        initialRole: initialRoles[field] ?? role,
        guess: plain()?.roles[key]?.[field] ?? null,
        samples: samplesOf(read, found.kind.nodes, found.name, read.roles[key]?.[field]),
      });
    }
    fields.sort((a, b) => roleRank(a.role) - roleRank(b.role));
    const name = kindName(kind.name);
    const cut = cutIn(current, key);
    return {
      key,
      name,
      count: kind.count,
      sources: sourcesOf(dataset, mapping, key),
      matchedOn: matchedOnOf(mapping, key),
      fields,
      cut,
      initialCut: before ? cutIn(before, key) : cut,
      guessCut: cutIn(unsaid, key),
      renamed: name !== kindName(before?.kinds.get(key)?.name ?? kind.name),
    };
  });

  const relations: ViewRelation[] = [...current.relations].map(([key, relation]) => {
    const earlier = before?.relations.get(key) ?? relation;
    const name = relationName(relation.name);
    return {
      key,
      name,
      count: relation.count,
      meaning: relation.meaning,
      initialMeaning: earlier.meaning,
      guess: unsaid?.relations.get(key)?.meaning ?? null,
      flipped: relation.flipped,
      initialFlipped: earlier.flipped,
      pairs: relation.pairs,
      via: viaOf(dataset, current, key),
      renamed: name !== relationName(earlier.name),
    };
  });

  let changeCount = 0;
  for (const kind of kinds) {
    // A cut that comes or goes with a new Name is that Name's change, not one of its own.
    const cutChanged = kind.cut !== null && kind.initialCut !== null && kind.cut !== kind.initialCut;
    changeCount += Number(kind.renamed) + Number(cutChanged);
    for (const field of kind.fields) changeCount += Number(field.role !== field.initialRole);
  }
  for (const relation of relations) {
    changeCount +=
      Number(relation.renamed) +
      Number(relation.meaning !== relation.initialMeaning) +
      Number(relation.flipped !== relation.initialFlipped);
  }

  return {
    title: dataset.name,
    fileCount: dataset.files.length,
    nodeCount: dataset.stats.nodeCount,
    linkCount: dataset.stats.linkCount,
    placedCount: dataset.stats.positionedNodes,
    kinds,
    relations,
    leftOut: [...dataset.stats.droppedNodeFields],
    changeCount,
  };
};

/**
 * The relation map's view of a Blueprint summary alone (#193), with no files and no Dataset: the
 * kinds and relations a Ready mapping keeps of the Dataset it was made on, in the summary's own
 * order (by name) and keyed by the names it gives them. No counts: a summary has none. A
 * containment keeps which end is the parent.
 */
export const summaryView = (summary: BlueprintSummary, title = ""): MapView => ({
  title,
  kinds: summary.kinds.map((kind) => ({ key: kind.name, name: kindName(kind.name) })),
  relations: summary.relations.map((relation) => ({
    key: relation.name,
    name: relationName(relation.name),
    meaning: relation.character,
    ...(relation.character === "containment" ? { parentEnd: relation.parentEnd } : {}),
    pairs: relation.pairs.map((pair) => ({ from: pair.from, to: pair.to })),
  })),
});
