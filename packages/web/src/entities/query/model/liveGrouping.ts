
import { collectQueryRefs, groupingDeps } from "./collectQueryRefs";
import type { Effector, Source } from "./derivedQuery";
import { groupingSpecKey, type GroupingKey, type GroupingProducer, type GroupingSpec } from "./grouping";
import {
  LIVE_GROUPING_HANDLE,
  LIVE_GROUPING_ID,
  isGroupEffectId,
  isLiveGrouping,
  isTourGrouping,
} from "./groupingIds";
import {
  normalizeHandle,
  resultIdForNamedQuery,
  uniqueHandle,
  type NamedQuery,
} from "./namedQuery";
import type { QuerySequence } from "./querySequence";

import { printGrouping, printGroupingKey } from "@/entities/query/command/text/groupingGrammar";

/**
 * The live Group by (scene-chrome spec §7, R21-R25): how the Scene is grouped right now is one
 * system Grouping line under a fixed id, saved with the Workspace and listed among Scene Queries'
 * automatic rows, not with a person's queries.
 * Anything that REFERENCES the live line (a Group's hide query, a path stop on a Group, a
 * Timeline Block) freezes a copy of it first, so the reference keeps meaning what it meant when
 * the Group by moves on. These are the pure helpers; the store seam that applies them is
 * `namedQueryStore.ts`.
 *
 * React-free by rule 7. The ids and their predicates live in the leaf `groupingIds.ts`, so
 * `queryOrigin.ts` can read them without closing an import cycle through this module.
 */

export { LIVE_GROUPING_HANDLE, LIVE_GROUPING_ID, isLiveGrouping } from "./groupingIds";

/** A query whose producer is a Grouping. */
export type GroupingQuery = NamedQuery & { producer: GroupingProducer };

export const isGroupingQuery = (query: NamedQuery): query is GroupingQuery => query.producer.kind === "grouping";

/** A listed Grouping line: any Grouping line but the live one. */
export const isFrozenCopy = (query: NamedQuery): query is GroupingQuery =>
  isGroupingQuery(query) && !isLiveGrouping(query);

/** One key's part of a handle: its printed word. */
const handleWord = (key: GroupingKey): string => printGroupingKey(key).replace(/[^a-z0-9]/gi, "");

/** `group by folder then community` → `groupfoldercommunity`. */
export const handleBase = (spec: GroupingSpec): string =>
  normalizeHandle(`group${spec.keys.map(handleWord).join("")}`);

/** The live Group by as a fresh query: arranges and outlines, switched on. */
export const liveGroupingQuery = (spec: GroupingSpec, handles: ReadonlySet<string>): GroupingQuery => ({
  id: LIVE_GROUPING_ID,
  handle: uniqueHandle(LIVE_GROUPING_HANDLE, handles),
  label: printGrouping(spec),
  origin: "system",
  producer: {
    kind: "grouping",
    keys: spec.keys.map((key) => ({ ...key })),
    ...(spec.scope ? { scope: spec.scope } : {}),
    arrange: true,
    outline: true,
  },
});

// --- References ----------------------------------------------------------------------------

/** Whether the query's id says it is a Group effect, whose `parentId` is a reference (spec §7.2). */
const groupEffectParent = (query: NamedQuery): string[] =>
  query.parentId !== undefined && isGroupEffectId(query.id) ? [query.parentId] : [];

/**
 * The ids of the Grouping lines `query` reads: `inGroup` Sources, `byQueryResult` on a line's
 * result id, and a Group effect's `parentId` (the fold's `group-fold:` parent is not one, spec
 * §7.2). A compound's children are read too. Only ids of `lines` come back.
 */
export const groupingRefsOf = (query: NamedQuery, lines: readonly GroupingQuery[]): Set<string> => {
  const lineIds = new Set(lines.map((line) => line.id));
  const lineByResult = new Map(lines.map((line) => [resultIdForNamedQuery(line), line.id]));
  const found = new Set<string>();
  const read = (q: NamedQuery): void => {
    const { producer } = q;
    if (producer.kind === "pipeline") {
      for (const id of groupingDeps(producer.source, producer.effectors)) found.add(id);
      for (const result of collectQueryRefs(producer.source, producer.effectors)) {
        const line = lineByResult.get(result);
        if (line) found.add(line);
      }
    } else if (producer.kind === "compound") {
      producer.children.forEach(read);
    }
    for (const parent of groupEffectParent(q)) found.add(parent);
  };
  read(query);
  return new Set([...found].filter((id) => lineIds.has(id)));
};

/** The ids of the Grouping lines the Blocks name by handle. */
export const blockGroupingRefs = (
  sequences: readonly QuerySequence[],
  lines: readonly GroupingQuery[]
): Set<string> => {
  const lineByHandle = new Map(lines.map((line) => [line.handle, line.id]));
  const found = new Set<string>();
  for (const sequence of sequences) {
    for (const block of sequence.blocks) {
      for (const handle of block.enables) {
        const id = lineByHandle.get(handle);
        if (id) found.add(id);
      }
    }
  }
  return found;
};

/** The ids of the Grouping lines among `lines` that something references: a query ({@link groupingRefsOf}) or a Block. */
export const referencedGroupingIds = (
  queries: readonly NamedQuery[],
  sequences: readonly QuerySequence[],
  lines: readonly GroupingQuery[]
): Set<string> => {
  const referenced = blockGroupingRefs(sequences, lines);
  for (const query of queries) for (const id of groupingRefsOf(query, lines)) referenced.add(id);
  return referenced;
};

// --- Frozen copies -------------------------------------------------------------------------

/**
 * The frozen copy whose spec is the live line's, if any. The demo tour's lines are never one:
 * they belong to the tour, so a person's hide, path stop or Capture mints a copy of its own even
 * when the live spec equals a tour line's.
 */
export const frozenCopyFor = (queries: readonly NamedQuery[], live: GroupingQuery): GroupingQuery | undefined => {
  const specKey = groupingSpecKey(live.producer);
  return queries.find(
    (query): query is GroupingQuery =>
      isFrozenCopy(query) && !isTourGrouping(query) && groupingSpecKey(query.producer) === specKey
  );
};

/** A new frozen copy of the live line: its keys, scope, groupColors and paintNodes; arrange and outline false. */
export const mintFrozenCopy = (
  queries: readonly NamedQuery[],
  live: GroupingQuery,
  makeId: () => string
): GroupingQuery => {
  const { keys, scope, groupColors, paintNodes } = live.producer;
  return {
    id: makeId(),
    handle: uniqueHandle(handleBase(live.producer), new Set(queries.map((query) => query.handle))),
    label: printGrouping(live.producer),
    origin: "user",
    producer: {
      kind: "grouping",
      keys: keys.map((key) => ({ ...key })),
      ...(scope ? { scope } : {}),
      ...(groupColors ? { groupColors: { ...groupColors } } : {}),
      ...(paintNodes !== undefined ? { paintNodes } : {}),
      arrange: false,
      outline: false,
    },
  };
};

const rewriteEffectors = (
  effectors: Effector[],
  rewrite: (source: Source) => Source
): Effector[] =>
  effectors.map((effector) =>
    effector.kind === "not" || effector.kind === "and" || effector.kind === "or"
      ? { ...effector, source: rewrite(effector.source) }
      : effector
  );

/**
 * `query` with every reference to `fromId` (`inGroup.grouping`, `byQueryResult` on its result
 * id, `parentId`) pointing at `to`. `parentId` moves only when it equals `fromId`.
 */
export const rewriteGroupingRefs = (query: NamedQuery, fromId: string, to: GroupingQuery): NamedQuery => {
  const fromResult = resultIdForNamedQuery({ id: fromId, handle: "", producer: to.producer });
  const toResult = resultIdForNamedQuery(to);
  const rewrite = (source: Source): Source => {
    switch (source.kind) {
      case "inGroup":
        return source.grouping === fromId ? { ...source, grouping: to.id } : source;
      case "byQueryResult":
        return source.queryId === fromResult ? { ...source, queryId: toResult } : source;
      case "not":
        return { ...source, source: rewrite(source.source) };
      case "and":
      case "or":
        return { ...source, sources: source.sources.map(rewrite) };
      case "derive":
        return { ...source, source: rewrite(source.source), effectors: rewriteEffectors(source.effectors, rewrite) };
      case "edgePattern":
        return { ...source, from: rewrite(source.from), ...(source.to ? { to: rewrite(source.to) } : {}) };
      case "path":
        // A stop saved before #233 is a list of node ids; it names no Group, so it stays.
        return {
          ...source,
          stops: (source.stops as readonly unknown[]).map((stop) => (Array.isArray(stop) ? stop : rewrite(stop as Source))) as Source[],
        };
      default:
        // Deliberate catch-all: the other kinds name no Grouping.
        return source;
    }
  };
  const { producer } = query;
  const next: NamedQuery =
    producer.kind === "pipeline"
      ? {
          ...query,
          producer: {
            ...producer,
            source: rewrite(producer.source),
            effectors: rewriteEffectors(producer.effectors, rewrite),
          },
        }
      : producer.kind === "compound"
        ? {
            ...query,
            producer: { ...producer, children: producer.children.map((child) => rewriteGroupingRefs(child, fromId, to)) },
          }
        : query;
  return next.parentId === fromId ? { ...next, parentId: to.id } : next;
};

/** The live Group by among `queries`, or null before anything has grouped the Scene. */
export const liveGroupingLine = (queries: readonly NamedQuery[]): GroupingQuery | null =>
  queries.find((query): query is GroupingQuery => isLiveGrouping(query) && isGroupingQuery(query)) ?? null;

/**
 * What the store writes for `incoming`: itself, or (when it references the live line) a frozen
 * copy plus itself rewritten to read the copy. The copy is reused when one already holds the
 * live line's spec (`copy` is then absent: nothing new to write). The live line itself, and a
 * write while no live line exists, pass through.
 */
export const freezeLiveReferences = (
  queries: readonly NamedQuery[],
  incoming: NamedQuery,
  makeId: () => string
): { query: NamedQuery; copy?: GroupingQuery } => {
  const live = liveGroupingLine(queries);
  if (!live || isLiveGrouping(incoming) || !groupingRefsOf(incoming, [live]).has(live.id)) {
    return { query: incoming };
  }
  const existing = frozenCopyFor(queries, live);
  const copy = existing ?? mintFrozenCopy(queries, live, makeId);
  return { query: rewriteGroupingRefs(incoming, live.id, copy), ...(existing ? {} : { copy }) };
};

/**
 * `queries` less every frozen copy named in `candidates` that nothing references (no query by
 * {@link groupingRefsOf}, no Block). `candidates` are the copies that just lost a reference in
 * this write: a copy nobody ever referenced, or one whose Timeline was deleted earlier, stays
 * listed until removed by hand (spec CR6). The live line is never swept, and neither is a
 * copy that still arranges or outlines: an older Workspace's kept line holding the Scene's look.
 */
export const withoutUnreferencedCopies = (
  queries: readonly NamedQuery[],
  sequences: readonly QuerySequence[],
  candidates: ReadonlySet<string>
): NamedQuery[] => {
  const referenced = referencedGroupingIds(queries, sequences, queries.filter(isGroupingQuery));
  return queries.filter(
    (query) =>
      !(
        isFrozenCopy(query) &&
        candidates.has(query.id) &&
        !referenced.has(query.id) &&
        !query.producer.arrange &&
        !query.producer.outline
      )
  );
};
