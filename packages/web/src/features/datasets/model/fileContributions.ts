import { mappedPlaces, type Mapping, type MappingCollection } from "@semantra/core";
import { readMappingCollection } from "@semantra/core/graph";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { fillMessage, fillPlural, type PluralMessage } from "@/features/datasets/drawer/datasetsCopy";
import { VIEW_WORDS } from "@/features/datasets/mapping/mappingView";

/** One of an imported Dataset's stacked files, and what it gave the Dataset. */
export interface FileContribution {
  name: string;
  /** What the file gave, in words: "59 Part · 66 links" or "12 Part group · places". */
  gave: string;
}

/**
 * One message per phrase, with named slots, and a count's plural forms as whole messages (as in
 * `datasetsCopy.ts`), so a translation replaces messages and never glues fragments. The phrases
 * are listed with middots.
 */
const PHRASES = {
  records: "{count} {kind}",
  nodes: { one: "{count} node", other: "{count} nodes" },
  links: { one: "{count} link", other: "{count} links" },
  places: "places",
  nothing: "Nothing read from this file",
  /** What a top-level key holds (#205). */
  items: { one: "{count} item", other: "{count} items" },
  keys: { one: "{count} key", other: "{count} keys" },
  /** A collection joined to a kind read first from another: "Fields for the 59 Part, matched on their gltf_index". */
  joined: "Fields for the {count} {kind}, matched on their {id}",
  /** `{id}` when the records are matched on the keys they are filed under. */
  byKeys: "keys",
  /** Links read from a field of the records: "70 contains links". */
  relationLinks: { one: "{count} {relation} link", other: "{count} {relation} links" },
  /** A links list split by a field: "104 links: interference 66, clearance 2". */
  linksBy: "{links}: {relations}",
  linksOf: "{relation} {count}",
  /** One node-link file's lists: "393 nodes, in 4 kinds". */
  nodesIn: "{nodes}, in {kinds}",
  linksIn: "{links}, in {relations}",
  kinds: { one: "{count} kind", other: "{count} kinds" },
  relations: { one: "{count} relation", other: "{count} relations" },
} as const satisfies Record<string, string | PluralMessage>;
const LIST_SEPARATOR = " · ";
/** A scalar a key holds is shown up to this many characters. */
const HOLDS_MAX = 28;
const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

type RawRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const present = (value: unknown): boolean => value !== undefined && value !== null;

/**
 * A collection's records in its file and its links list, as the read itself takes them (core's
 * `readMappingCollection`): nested records flattened, a split's own records, each with a usable
 * id. So what a file gave is counted as the Dataset's Records count it.
 */
const read = (json: unknown, rule: MappingCollection): { records: RawRecord[]; links: RawRecord[] } =>
  readMappingCollection(json, rule) ?? { records: [], links: [] };

/** The fields a node's place is read from (`center_world`, then `center`; the first of `x,y,z`). */
const placeFields = (mapping: Mapping): string[] => mappedPlaces(mapping.fields).map((place) => place.split(",")[0]!);

/** A kind as it is shown: its corrected name, else the one the files give it. */
const shownKind = (mapping: Mapping, kind: string): string =>
  mapping.readings.kinds.find((reading) => reading.kind === kind)?.rename ?? kind;

/** A relation as it is shown: its corrected name, else the one the files give it. */
const shownRelation = (mapping: Mapping, relation: string): string =>
  mapping.readings.relations.find((reading) => reading.relation === relation)?.rename ?? (relation || VIEW_WORDS.unnamedRelation);

/** What one file gave a Dataset read through several collections (kinds). */
const gaveFromKinds = (mapping: Mapping, json: unknown, file: number): string[] => {
  const phrases: string[] = [];
  let links = 0;
  let places = false;
  const fields = placeFields(mapping);
  for (const kind of mapping.kinds) {
    const collections = kind.collections.filter((collection) => collection.file === file);
    if (collections.length === 0) continue;
    let count = 0;
    for (const collection of collections) {
      const { records, links: listed } = read(json, collection);
      count += records.length;
      links += listed.length;
      if (fields.some((field) => records.some((record) => present(record[field])))) places = true;
    }
    phrases.push(fillMessage(PHRASES.records, { count: count.toLocaleString("en-US"), kind: shownKind(mapping, kind.name) }));
  }
  if (links > 0) phrases.push(fillPlural(PHRASES.links, links));
  if (places) phrases.push(PHRASES.places);
  return phrases;
};

/** What a single node-link file gave: the nodes and links read from it. */
const gaveAsNodeLink = (dataset: ImportedDataset): string[] => [
  fillPlural(PHRASES.nodes, dataset.stats.nodeCount),
  fillPlural(PHRASES.links, dataset.stats.linkCount),
  ...(dataset.stats.positionedNodes > 0 ? [PHRASES.places] : []),
];

/**
 * Each of an imported Dataset's files, in order: its name and what it gave, in words. The file's
 * size as dropped is kept on the file itself (`SizedGraphFile.bytes`, #204); its size written out
 * again is measured off the main thread by the Dataset's page (#205), never here.
 */
export const fileContributions = (dataset: ImportedDataset): FileContribution[] =>
  dataset.files.map((file, index) => {
    const { fileMapping } = dataset;
    const phrases =
      fileMapping.kinds.length > 0
        ? gaveFromKinds(fileMapping, file.json, index)
        : index === 0
          ? gaveAsNodeLink(dataset)
          : [];
    return {
      name: file.name,
      gave: phrases.length > 0 ? phrases.join(LIST_SEPARATOR) : PHRASES.nothing,
    };
  });

/* ------------------------------------------------------------------------------------------ */
/* What each top-level key became, and what was left out (#205)                                */
/* ------------------------------------------------------------------------------------------ */

/** One top-level key of a file: what it holds, and what the Dataset made of it. */
export interface FileKey {
  key: string;
  /** What it holds, in words: "59 items", "3 keys", `"1.2.0"`, `false`. */
  holds: string;
  /** What the read made of it: "59 Part", "104 links: interference 66, clearance 2"; null when nothing was read from it. */
  became: string | null;
}

/** What a file's read left out of the Dataset. */
export interface FileLeftOut {
  /** Fields that hold lists of lists or of objects, which a node or a link cannot keep as a field. */
  listsOfLists: string[];
  /** Fields a correction hides. */
  hidden: string[];
}

export interface FileReading {
  keys: FileKey[];
  leftOut: FileLeftOut;
}

/** What a key holds, in words: a list's length, a record's keys, or a scalar as it is written. */
const holdsWords = (value: unknown): string => {
  if (Array.isArray(value)) return fillPlural(PHRASES.items, value.length);
  if (isRecord(value)) return fillPlural(PHRASES.keys, Object.keys(value).length);
  const text = JSON.stringify(value) ?? String(value);
  return text.length > HOLDS_MAX ? `${text.slice(0, HOLDS_MAX - 1)}…` : text;
};

/** How many ids a record's field lists: each of a list's, or the one it holds. */
const idsIn = (value: unknown): number => {
  if (Array.isArray(value)) return value.filter(present).length;
  return typeof value === "string" || typeof value === "number" ? 1 : 0;
};

/** What a kind's records are matched on across its files: the field of one that carries its id, else their keys. */
const matchedOn = (collections: readonly MappingCollection[]): string => {
  for (const collection of collections) if (collection.id.from === "field") return collection.id.field;
  return PHRASES.byKeys;
};

/** A links list in words: how many, and by relation when a field names each link's relation. */
const linksWords = (mapping: Mapping, links: readonly RawRecord[], kindField: string | null): string => {
  const all = fillPlural(PHRASES.links, links.length);
  if (kindField === null || links.length === 0) return all;
  const counts = new Map<string, number>();
  for (const link of links) {
    // As the read names a link's relation: its field's text, or none.
    const value = link[kindField];
    const relation = typeof value === "string" && value.trim() !== "" ? value : "";
    counts.set(relation, (counts.get(relation) ?? 0) + 1);
  }
  const relations = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([relation, count]) =>
      fillMessage(PHRASES.linksOf, { relation: shownRelation(mapping, relation), count: count.toLocaleString("en-US") }),
    );
  return fillMessage(PHRASES.linksBy, { links: all, relations: relations.join(", ") });
};

/** What a key of a file read through several collections became: its kinds, their relations, its links. */
const becameFromKinds = (mapping: Mapping, json: unknown, file: number, key: string): string | null => {
  const phrases: string[] = [];
  for (const kind of mapping.kinds) {
    const name = shownKind(mapping, kind.name);
    kind.collections.forEach((collection, place) => {
      if (collection.file === file && collection.key === key) {
        const { records } = read(json, collection);
        const count = records.length.toLocaleString("en-US");
        // The kind's first collection names its records; another one joins more fields to them.
        phrases.push(
          place === 0
            ? fillMessage(PHRASES.records, { count, kind: name })
            : fillMessage(PHRASES.joined, { count, kind: name, id: matchedOn(kind.collections) }),
        );
        // Links read from the records' fields, by relation: two fields may build one relation.
        const byRelation = new Map<string, number>();
        for (const relation of mapping.relations) {
          if (relation.kind !== kind.name) continue;
          const links = records.reduce((sum, record) => sum + idsIn(record[relation.field]), 0);
          const shown = shownRelation(mapping, relation.name);
          if (links > 0) byRelation.set(shown, (byRelation.get(shown) ?? 0) + links);
        }
        for (const [relation, links] of byRelation) phrases.push(fillPlural(PHRASES.relationLinks, links, { relation }));
      }
      if (collection.file === file && collection.links?.key === key) {
        phrases.push(linksWords(mapping, read(json, collection).links, collection.links.kindField));
      }
    });
  }
  return phrases.length > 0 ? listFormat.format(phrases) : null;
};

/** The key of a node-link file that holds its links: `links`, else `edges`. */
const nodeLinkLinksKey = (json: unknown): string | null =>
  isRecord(json) && Array.isArray(json.links) ? "links" : isRecord(json) && Array.isArray(json.edges) ? "edges" : null;

/** What a key of a single node-link file became: its nodes in their kinds, its links in their relations. */
const becameAsNodeLink = (dataset: ImportedDataset, key: string): string | null => {
  const { stats, blueprint } = dataset;
  // In the kinds and relations its Blueprint counts, as the page's heading does.
  if (key === "nodes") {
    const nodes = fillPlural(PHRASES.nodes, stats.nodeCount);
    const kinds = blueprint.kinds.length;
    return kinds > 1 ? fillMessage(PHRASES.nodesIn, { nodes, kinds: fillPlural(PHRASES.kinds, kinds) }) : nodes;
  }
  if (key === nodeLinkLinksKey(dataset.files[0]?.json)) {
    const links = fillPlural(PHRASES.links, stats.linkCount);
    const relations = blueprint.relations.length;
    return relations > 1 ? fillMessage(PHRASES.linksIn, { links, relations: fillPlural(PHRASES.relations, relations) }) : links;
  }
  return null;
};

/** The records and links a file gave the read: where a field it left out may be found. */
const readRecordsOf = (dataset: ImportedDataset, file: number): RawRecord[] => {
  const { json } = dataset.files[file] ?? {};
  const mapping = dataset.fileMapping;
  if (mapping.kinds.length === 0) {
    if (file !== 0 || !isRecord(json)) return [];
    const linksKey = nodeLinkLinksKey(json);
    return [
      ...(Array.isArray(json.nodes) ? json.nodes.filter(isRecord) : []),
      ...(linksKey ? (json[linksKey] as unknown[]).filter(isRecord) : []),
    ];
  }
  return mapping.kinds.flatMap((kind) =>
    kind.collections
      .filter((collection) => collection.file === file)
      .flatMap((collection) => {
        const { records, links } = read(json, collection);
        return [...records, ...links];
      }),
  );
};

/** Whether any of the records has a field, by its name or by the name it was flattened from (`a.b` from `a`). */
const hasField = (records: readonly RawRecord[], field: string): boolean => {
  const top = field.split(".")[0]!;
  return records.some((record) => record[field] !== undefined || record[top] !== undefined);
};

/**
 * What one of an imported Dataset's files became, key by key (#205): what each top-level key
 * holds and what the read made of it ("Not read" when nothing), and the fields left out of what
 * it gave: lists of lists, and fields a correction hides. Counted from the file as read, so it
 * says what this file gave even when another file gives the same kind more.
 */
export const fileReading = (dataset: ImportedDataset, file: number): FileReading => {
  const { json } = dataset.files[file] ?? {};
  const mapping = dataset.fileMapping;
  const keys = isRecord(json)
    ? Object.keys(json).map((key) => ({
        key,
        holds: holdsWords(json[key]),
        became:
          mapping.kinds.length > 0
            ? becameFromKinds(mapping, json, file, key)
            : file === 0
              ? becameAsNodeLink(dataset, key)
              : null,
      }))
    : [];
  const records = readRecordsOf(dataset, file);
  const dropped = [...dataset.stats.droppedNodeFields, ...dataset.stats.droppedLinkFields];
  const hiddenFields = [
    ...mapping.readings.kinds.flatMap((reading) =>
      Object.entries(reading.roles)
        .filter(([, role]) => role === "hide")
        .map(([field]) => field),
    ),
    ...(mapping.readings.hiddenLinkFields ?? []),
  ];
  return {
    keys,
    leftOut: {
      listsOfLists: [...new Set(dropped)].filter((field) => hasField(records, field)),
      hidden: [...new Set(hiddenFields)].filter((field) => hasField(records, field)),
    },
  };
};
