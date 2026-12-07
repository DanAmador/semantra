import Fuse, {
  type Expression,
  type FuseResult,
  type IFuseOptions,
} from "fuse.js";

import type {
  CommandSearchDocument,
  QueryTextContext,
  CommandEntity,
} from "./queryTextTypes";

import {
  all,
  byId,
  type EditableAction,
} from "@/entities/query/model/derivedQuery";
import { normalizeForCompare as normalize } from "@/shared/lib/formatting";



export type CommandFuse = Fuse<CommandSearchDocument>;

// RDF/OWL schema terms that appear as node "kinds" but are scaffolding, excluded from the vocabulary.
const META_KINDS = new Set<string>([
  "Class",
  "ObjectProperty",
  "DatatypeProperty",
  "AnnotationProperty",
  "FunctionalProperty",
  "NamedIndividual",
  "Ontology",
  "Thing",
  "Restriction",
]);

const EFFECTS: Array<{ effect: EditableAction; aliases: string[] }> = [
  { effect: "label", aliases: ["label", "tag", "name", "mark"] },
  { effect: "highlight", aliases: ["highlight", "hilite", "emphasize", "show"] },
  { effect: "dim", aliases: ["dim", "fade", "deemphasize", "mute"] },
  { effect: "hide", aliases: ["hide", "filter out", "remove", "exclude"] },
  { effect: "attract", aliases: ["attract", "pull", "sink", "force"] },
];

const compact = (values: Array<string | null | undefined>): string[] =>
  values
    .filter((value): value is string => Boolean(value && value.trim()))
    .map((value) => normalize(value));

const unique = (values: string[]): string[] => Array.from(new Set(values));

/** A kind's own names: itself, its plural, and `people`/`persons` for person (all normalized). */
export const kindAliases = (kind: string): string[] => {
  const lower = normalize(kind);
  const plural =
    lower.endsWith("y") && lower.length > 1
      ? `${lower.slice(0, -1)}ies`
      : lower.endsWith("s")
        ? lower
        : `${lower}s`;
  const special = lower === "person" ? ["people", "persons"] : [];
  return unique([lower, plural, ...special]);
};

const makeDoc = (
  input: Omit<CommandSearchDocument, "terms">
): CommandSearchDocument => ({
  ...input,
  aliases: unique(input.aliases.map(normalize)),
  terms: unique([input.label, input.value, ...input.aliases].map(normalize)).join(
    " "
  ),
});

const kindCountsCache = new WeakMap<CommandEntity[], Map<string, number>>();

const computeCommandDocuments = (
  context: QueryTextContext
): CommandSearchDocument[] => {
  const docs: CommandSearchDocument[] = [];
  
  let kindCounts = kindCountsCache.get(context.entities);
  if (!kindCounts) {
    kindCounts = new Map<string, number>();
    for (const entity of context.entities) {
      if (!entity.type) continue;
      kindCounts.set(entity.type, (kindCounts.get(entity.type) ?? 0) + 1);
    }
    kindCountsCache.set(context.entities, kindCounts);
  }

  for (const { effect, aliases } of EFFECTS) {
    docs.push(
      makeDoc({
        id: `effect:${effect}`,
        group: "effect",
        label: effect,
        value: effect,
        aliases,
        action: effect,
      })
    );
  }

  for (const source of context.dataSources ?? []) {
    docs.push(
      makeDoc({
        id: `data-source:${source.sourceId}`,
        group: "dataSource",
        label: source.sourceName || source.sourceId,
        value: source.sourceId,
        aliases: compact([
          source.sourceId,
          source.sourceName,
          "project",
          "data source",
          source.status,
        ]),
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        connectorId: source.connectorId,
        count: source.nodes,
      })
    );
  }

  for (const nq of context.namedQueries ?? []) {
    docs.push(
      makeDoc({
        id: `named-query:${nq.id}`,
        group: "namedQuery",
        label: `@${nq.handle}`,
        value: `@${nq.handle}`,
        aliases: compact([nq.handle, nq.label, "query", "saved query"]),
      })
    );
  }

  docs.push(
    makeDoc({
      id: "selector:all",
      group: "selector",
      label: "all nodes",
      value: "all",
      aliases: ["all", "everything", "all nodes"],
      source: all(),
    }),
    makeDoc({
      id: "selector:selected",
      group: "selector",
      label: "selected",
      value: "selected",
      aliases: ["selected", "selection", "current selection"],
      // No baked `source`: the `selected` atom is resolved against the live selection
      // at lowering time, not from this doc. Baking it here previously rebuilt the
      // whole Fuse index on every selection change (a ~1s freeze); keep it selection-free.
    })
  );

  docs.push(
    makeDoc({
      id: "effector:neighbors",
      group: "effector",
      label: "+1 neighbor",
      value: "neighbors",
      aliases: ["neighbor", "neighbors", "direct neighbors", "+1 neighbor"],
    }),
    makeDoc({
      id: "effector:path",
      group: "effector",
      label: "path between",
      value: "path",
      aliases: ["path", "path between", "connected path", "route"],
    })
  );

  for (const kind of context.knownKinds) {
    // Exclude RDF/OWL meta-kinds; see META_KINDS above.
    if (META_KINDS.has(kind)) continue;
    docs.push(
      makeDoc({
        id: `kind:${kind}`,
        group: "nodeKind",
        label: kind,
        value: kind,
        aliases: kindAliases(kind),
        nodeKind: kind,
        count: kindCounts.get(kind) ?? 0,
      })
    );
  }

  for (const edgeType of context.knownEdgeTypes ?? []) {
    // `has:<edgeType>` selects nodes touching that relationship.
    docs.push(
      makeDoc({
        id: `has:${edgeType}`,
        group: "edgeType",
        label: `has:${edgeType}`,
        value: `has:${edgeType}`,
        aliases: compact([edgeType, `has ${edgeType}`, `with ${edgeType}`]),
        edgeType,
      })
    );
  }

  // Raw entities are excluded from the main document index (CPU/memory overhead per
  // keystroke); they're resolved on-demand via searchEntityDocuments.


  docs.push(
    makeDoc({
      id: "template:effect-selector",
      group: "template",
      label: "effect selector",
      value: "effect selector",
      aliases: [
        "highlight kind",
        "select entity",
        "dim selected",
        "hide documents",
      ],
    }),
    // Discovery entry for the flagship `path` grammar; the connector owns the runnable
    // candidates, this template just makes the printed form discoverable in the vocabulary.
    // #76: the printed form is exactly what the remote grammar parses (`path <A> to <B>`);
    // the old `path: A to B` carried a colon the grammar rejects.
    makeDoc({
      id: "template:path",
      group: "template",
      label: "fetch path <A> to <B>",
      value: "fetch path <A> to <B>",
      aliases: [
        "fetch path",
        "path",
        "path between",
        "path a to b",
        "find path",
        "route between",
        "connect entities",
      ],
    }),
    // Discovery entry for `detach <source>` (inverse of `attach`); runnable candidates
    // come from structuralCandidatesFor's detach branch, this just makes it findable.
    makeDoc({
      id: "template:detach",
      group: "template",
      label: "detach <source>",
      value: "detach <source>",
      aliases: [
        "detach",
        "disconnect",
        "detach source",
        "remove data source",
        "unattach",
      ],
    }),
    // Discovery entry for `<entity> +N` (seed + connector-expand); Wikidata owns the
    // runnable candidates, this template surfaces the printed form in the vocabulary.
    makeDoc({
      id: "template:expand",
      group: "template",
      label: "<entity> +1",
      value: "<entity> +1",
      aliases: [
        "expand",
        "expand neighbors",
        "seed and expand",
        "grow neighbors",
        "entity plus one",
        "+1",
      ],
    })
  );

  return docs;
};

/**
 * Documents are expensive to build (one per graph node) and re-requested on every
 * keystroke. Selection-independent, so memoized by the stable `entities` array plus
 * a signature of the other inputs; selection changes reuse the cache instead of rebuilding O(nodes) indices.
 */
interface DocumentsCacheEntry {
  sig: string;
  docs: CommandSearchDocument[];
}
const documentsCache = new WeakMap<CommandEntity[], DocumentsCacheEntry>();

/** Identity of every index input EXCEPT selection (cheap relative to entities). */
const documentsSignature = (context: QueryTextContext): string =>
  [
    context.knownKinds.join(""),
    (context.knownEdgeTypes ?? []).join(""),
    (context.dataSources ?? [])
      .map((s) => `${s.sourceId}:${s.nodes ?? ""}:${s.status ?? ""}`)
      .join(""),
    (context.namedQueries ?? []).map((q) => `${q.id}:${q.handle}`).join(""),
  ].join("");

export const buildCommandDocuments = (
  context: QueryTextContext
): CommandSearchDocument[] => {
  const sig = documentsSignature(context);
  const cached = documentsCache.get(context.entities);
  if (cached && cached.sig === sig) return cached.docs;
  const docs = computeCommandDocuments(context);
  documentsCache.set(context.entities, { sig, docs });
  return docs;
};

export const buildCommandIndex = (context: QueryTextContext): CommandFuse =>
  new Fuse(buildCommandDocuments(context), {
    keys: [
      { name: "label", weight: 0.4 },
      { name: "value", weight: 0.3 },
      { name: "aliases", weight: 0.25 },
      { name: "terms", weight: 0.05 },
      { name: "group", weight: 0.01 },
    ],
    includeScore: true,
    includeMatches: true,
    threshold: 0.35,
    ignoreLocation: true,
    useExtendedSearch: true,
    useTokenSearch: true,
  } as IFuseOptions<CommandSearchDocument>);

export const searchCommandDocuments = (
  fuse: CommandFuse,
  query: string,
  group?: CommandSearchDocument["group"]
): FuseResult<CommandSearchDocument>[] => {
  const text = query.trim();
  if (!text) return [];
  if (!group) return fuse.search(text);
  return fuse.search({
    $and: [
      { group },
      {
        $or: [{ label: text }, { value: text }, { aliases: text }, { terms: text }],
      },
    ],
  } as Expression);
};

export const selectedSource = (context: QueryTextContext) => {
  const parts = [];
  if (context.selectedNodeIds.length > 0) {
    parts.push(byId(context.selectedNodeIds));
  }
  // Edge selections are represented in the index, but v1 text commands only lower
  // selected node ids (applyEffect target support isn't active yet).
  return parts.length === 0 ? byId([]) : parts[0]!;
};

const entityFuseCache = new WeakMap<CommandEntity[], Fuse<CommandSearchDocument>>();
const entitySearchQueryCache = new WeakMap<CommandEntity[], Map<string, CommandSearchDocument[]>>();

const entityDoc = (e: CommandEntity): CommandSearchDocument =>
  makeDoc({
    id: `entity:${e.id}`,
    group: "entity",
    label: e.label || e.id,
    value: e.id,
    // N1: `e.type` used to be a fuzzy-searchable alias here, so a fragment that fuzzy-matched
    // a node's KIND word (e.g. "sum" against "human") could resolve to one arbitrary entity of
    // that kind, not just to `kind:human` — the same coincidental-fragment failure the nodeKind
    // confidence floor (see `resolveSource.ts`) closes, reopened through this entity's own type
    // alias. An entity's kind doesn't identify it as an individual; kind search already has its
    // own dedicated path (`kind:`/nodeKind), so it doesn't belong in an entity's own aliases.
    aliases: compact([e.id, e.label]),
    entityId: e.id,
  });

/**
 * Scene entities whose id or label IS `query` (case-insensitive, whole string). The `exact`
 * half of the entity search, exported on its own so the parser can tell an exact name from a
 * fuzzy hit (`sourceResolution.ts`).
 */
export const exactEntityDocuments = (
  entities: CommandEntity[],
  query: string,
  limit = 6
): CommandSearchDocument[] => {
  const needle = normalize(query);
  if (!needle) return [];
  return entities
    .filter((e) => normalize(e.id) === needle || (e.label && normalize(e.label) === needle))
    .slice(0, limit)
    .map(entityDoc);
};

export const searchEntityDocuments = (
  entities: CommandEntity[],
  query: string,
  limit = 6
): CommandSearchDocument[] => {
  const text = query.trim();
  if (!text) return [];

  // 1. Exact matches first (fast check)
  const matches = exactEntityDocuments(entities, text, limit);
  if (matches.length > 0) return matches;

  // 2. Fuzzy search (lazy-loaded Fuse index)
  // Fuzzy entity search is designed for entity names/labels/handles (short queries).
  // Beyond 32 characters, more than 3 words, or paths/refs with [/], a string is a sentence or command statement,
  // not an individual entity name; Bitap fuzzy search on 3000+ entities degrades to O(m*n)
  // and locks the main thread for hundreds of milliseconds.
  if (text.length > 32 || text.split(/\s+/).length > 3 || /[/@[\]]/.test(text)) {
    return [];
  }

  let queryCache = entitySearchQueryCache.get(entities);
  if (!queryCache) {
    queryCache = new Map();
    entitySearchQueryCache.set(entities, queryCache);
  }
  const cacheKey = `${text}:${limit}`;
  const cached = queryCache.get(cacheKey);
  if (cached) return cached;

  let fuse = entityFuseCache.get(entities);
  if (!fuse) {
    const docs = entities.map(entityDoc);
    fuse = new Fuse(docs, {
      keys: [
        { name: "label", weight: 0.7 },
        { name: "value", weight: 0.3 },
      ],
      threshold: 0.35,
      ignoreLocation: true,
    });
    entityFuseCache.set(entities, fuse);
  }
  const results = fuse.search(text).slice(0, limit).map((r) => r.item);
  queryCache.set(cacheKey, results);
  return results;
};
