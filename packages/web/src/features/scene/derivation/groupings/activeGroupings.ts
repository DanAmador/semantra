import { groupingGraphInputOf } from "./brainGroupingInput";
import { importedDatasetVocabulary } from "./datasetVocabulary";
import {
  algorithmGraphOf,
  algorithmScopeKey,
  groupingAlgorithmResults,
  type AlgorithmRungs,
  type AlgorithmSubject,
  type GroupingAlgorithmResults,
} from "./groupingAlgorithmResults";
import type { GroupingGraphInput } from "./groupingGraphInput";
import { computeGroupingMembership, fieldGroupKeys, type GroupingMembership } from "./groupingMembership";
import { groupingQueryLines, hasQueriesKey, queryLinesSignature } from "./groupingQueryLines";
import { defaultCategoryField, groupingKeyVocabulary } from "./groupingVocabulary";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { groupingFlagHolders, type GroupingQuery } from "@/entities/query/command/groupingCommands";
import type { Source } from "@/entities/query/model/derivedQuery";
import {
  groupingSpecKey,
  type GroupingAlgorithm,
  type GroupingKeyVocabulary,
  type GroupingSpec,
} from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { graphFactsFor, graphFactsRevision } from "@/features/graph-facts/graphFacts";
import { isCommunitiesAlone } from "@/features/scene/derivation/fold/foldHierarchy";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";

/**
 * The Groupings the Scene is arranged and outlined by (#123), read from the enabled Grouping
 * lines holding the Arrange and Outline switches. Consumers (#124: Tree mode, the forces,
 * territories) read this, React-free here or through `useActiveGroupings`.
 *
 * A `queries` key (#216 and after: every console query line is a Group) depends on the query
 * lines and their results too, so its membership is also keyed by `queryLinesSignature`.
 *
 * Everything is cached per brain and topology version: the graph is read once, each spec's
 * membership is computed once. A paint (hover, dim, selection) never bumps the topology
 * version, so it never recomputes.
 *
 * An algorithm key (louvain, components, k-core, #126) reads `groupingAlgorithmResults`, which
 * computes on a Worker: until its result for this graph lands the Groups are the last graph's
 * (none before the first), the membership says so (`pending`), and it is computed again when
 * the result lands (its `algorithmStamp` changes then). `useActiveGroupings` and the simulation
 * listen for the landing.
 */

/** One Grouping line's Groups, with the line it came from. */
export interface GroupingResult extends GroupingMembership {
  queryId: string;
  handle: string;
  spec: GroupingSpec;
  /**
   * For a Grouping with an algorithm key: which of the algorithm's results the Groups came from.
   * It changes when a result lands, so a cache keyed on the Grouping (Tree mode's targets, the
   * territories) rebuilds then, though the line and the topology did not change.
   */
  algorithmStamp?: string;
  /**
   * Only on the territories' own copy of the result while a fold climbs Louvain's levels
   * (`fold/foldOutline.ts`): which fold made it, and the finer Groups it added, which the line's
   * own Groups, its legend and its hide and colour lists do not hold.
   */
  foldKey?: string;
  foldGroupIds?: ReadonlySet<string>;
}

export interface ActiveGroupings {
  /** The Grouping Tree mode and the forces lay the Scene out by. */
  arrange?: GroupingResult;
  /** The Grouping territories draw. The same object as `arrange` when one line holds both. */
  outline?: GroupingResult;
}

export const NO_ACTIVE_GROUPINGS: ActiveGroupings = Object.freeze({});

/** The Scene's default category (#119): the field, and each node's key under it. */
export interface DefaultCategory {
  /** `defaultCategoryField`: `kind` for the node's own kind, else a property. */
  field: string;
  /** A node's category key, as a `field` Grouping keys it (per Dataset when id-like); null for none. */
  keyOf: (nodeId: string) => string | null;
}

export interface CachedMembership {
  membership: GroupingMembership;
  /** The algorithm results it read, as `algorithmStampOf` prints them; absent without an algorithm key. */
  stamp?: string;
  /**
   * The query lines it read, as `queryLinesSignature` prints them; absent without a `queries` key.
   * A different signature (a line added, switched, reordered, or its result worked out again)
   * means the Groups are out of date though the graph is not.
   */
  linesSignature?: string;
}

interface BrainCache {
  version: number;
  /** The Graph facts' registration it read (#216): a Connector's facts registered later re-read the graph. */
  factsRevision: number;
  input: GroupingGraphInput;
  vocabulary?: GroupingKeyVocabulary;
  defaultCategory?: DefaultCategory;
  memberships: Map<string, CachedMembership>;
  results: Map<string, { membership: GroupingMembership; result: GroupingResult }>;
  active?: ActiveGroupings;
}

const caches = new WeakMap<GraphologyBrain, BrainCache>();

const cacheFor = (brain: GraphologyBrain): BrainCache => {
  const version = brain.topologyVersion;
  const factsRevision = graphFactsRevision();
  const cached = caches.get(brain);
  if (cached && cached.version === version && cached.factsRevision === factsRevision) return cached;
  const fresh: BrainCache = {
    version,
    factsRevision,
    input: groupingGraphInputOf(brain),
    memberships: new Map(),
    results: new Map(),
  };
  caches.set(brain, fresh);
  return fresh;
};

/**
 * The key vocabulary for the brain's current graph, once per topology version. An imported
 * Dataset's nodes follow its Mapping (#144); a correction re-reads it, which changes the topology.
 */
export const groupingVocabularyFor = (brain: GraphologyBrain): GroupingKeyVocabulary => {
  const cache = cacheFor(brain);
  cache.vocabulary ??= groupingKeyVocabulary(cache.input, importedDatasetVocabulary);
  return cache.vocabulary;
};

/**
 * The Scene's default category (`defaultCategoryField`) and each node's key under it, once per
 * topology version: what the Cluster preset sorts by when no Grouping arranges (#119).
 */
export const defaultCategoryFor = (brain: GraphologyBrain): DefaultCategory => {
  const vocabulary = groupingVocabularyFor(brain);
  const cache = cacheFor(brain);
  if (!cache.defaultCategory) {
    const field = defaultCategoryField(vocabulary);
    const { keyOf } = fieldGroupKeys(cache.input.nodes, field);
    const keyById = new Map<string, string>();
    for (const node of cache.input.nodes) {
      const key = keyOf(node);
      if (key !== null) keyById.set(node.id, key);
    }
    cache.defaultCategory = { field, keyOf: (nodeId) => keyById.get(nodeId) ?? null };
  }
  return cache.defaultCategory;
};

/**
 * What an algorithm reads for a Grouping (#126): the brain's graph within the Grouping's scope.
 * Keyed by the brain and the scope, so every spec with that scope, the engine's and the key
 * menus' counts alike, reads the same results.
 */
const algorithmSubjectFor = (brain: GraphologyBrain, scope: Source | undefined): AlgorithmSubject => ({
  brain,
  scopeKey: algorithmScopeKey(scope),
  graph: () =>
    algorithmGraphOf(cacheFor(brain).input, scope ? evaluatePipelineCached(brain, scope, []).nodes : null),
});

/**
 * An algorithm's result on the whole graph (no scope): the one a `group by <algorithm>` line with
 * no scope reads, so the two never disagree. Asked for when missing or stale, never waited on.
 * The Inspector's fallback numbering reads Louvain through it (`sceneGroups.ts`, #185).
 */
export const wholeGraphAlgorithmRead = (
  brain: GraphologyBrain,
  algorithm: GroupingAlgorithm,
  results: GroupingAlgorithmResults = groupingAlgorithmResults
) => results.read(algorithmSubjectFor(brain, undefined), algorithm);

/** The stamp `wholeGraphAlgorithmRead` would give now, without asking for anything. */
export const wholeGraphAlgorithmStamp = (
  brain: GraphologyBrain,
  algorithm: GroupingAlgorithm,
  results: GroupingAlgorithmResults = groupingAlgorithmResults
): string => results.stampOf(algorithmSubjectFor(brain, undefined), algorithm);

/**
 * Louvain's levels for a spec whose only key is Communities, which a fold climbs rung by rung
 * (ticket semantra/supernodes/041); null for any other key list and before the first result.
 * Only looks at what has landed: the membership read of the same spec asks for the computation.
 */
export const groupingRungsFor = (
  brain: GraphologyBrain,
  spec: GroupingSpec,
  results: GroupingAlgorithmResults = groupingAlgorithmResults
): AlgorithmRungs | null =>
  isCommunitiesAlone(spec.keys) ? results.read(algorithmSubjectFor(brain, spec.scope), "louvain", { start: false }).rungs : null;

/** The distinct algorithms a spec's keys name, in key order. */
const algorithmsOf = (spec: GroupingSpec): GroupingAlgorithm[] => [
  ...new Set(spec.keys.flatMap((key) => (key.kind === "algorithm" ? [key.algorithm] : []))),
];

/** The stamps a membership's algorithm reads would carry now; undefined without an algorithm key. */
const algorithmStampOf = (
  results: GroupingAlgorithmResults,
  subject: AlgorithmSubject,
  spec: GroupingSpec
): string | undefined => {
  const algorithms = algorithmsOf(spec);
  return algorithms.length > 0 ? algorithms.map((algorithm) => results.stampOf(subject, algorithm)).join(",") : undefined;
};

/**
 * A spec's membership on the brain's graph, read with the algorithm results. `start: false`
 * only looks at the results already on hand and never asks for a computation (a menu's count
 * of a costly algorithm). A membership that waited for a result is computed again once one
 * lands; any other is kept for the topology version.
 */
export const groupingMembershipFor = (
  brain: GraphologyBrain,
  spec: GroupingSpec,
  {
    results = groupingAlgorithmResults,
    start = () => true,
    queries = useNamedQueryStore.getState().queries,
  }: {
    results?: GroupingAlgorithmResults;
    start?: (algorithm: GroupingAlgorithm) => boolean;
    /** The query lines a `queries` key reads; the query store's by default. */
    queries?: readonly NamedQuery[];
  } = {}
): CachedMembership => {
  const cache = cacheFor(brain);
  const subject = algorithmSubjectFor(brain, spec.scope);
  // The lines are read once, here, so the Groups and the signature that keys them agree.
  const lines = hasQueriesKey(spec) ? groupingQueryLines(brain, queries) : undefined;
  const linesSignature = lines ? queryLinesSignature(lines) : undefined;
  const cached = cache.memberships.get(groupingSpecKey(spec));
  if (
    cached &&
    cached.linesSignature === linesSignature &&
    (!cached.membership.pending || cached.stamp === algorithmStampOf(results, subject, spec))
  ) {
    return cached;
  }
  const membership = computeGroupingMembership(cache.input, spec.keys, {
    ...(spec.scope ? { scope: evaluatePipelineCached(brain, spec.scope, []).nodes } : {}),
    pathField: groupingVocabularyFor(brain).folder?.pathField ?? null,
    algorithm: (algorithm) => results.read(subject, algorithm, { start: start(algorithm) }),
    // A Graph fact a key names (#216), worked out from this same input, not the brain again.
    fact: (name) => graphFactsFor(brain, cache.input).valuesOf(name),
    // A person's query lines with their results, for a `queries` key.
    queryLines: () => lines ?? [],
  });
  const stamp = algorithmStampOf(results, subject, spec);
  const entry: CachedMembership = {
    membership,
    ...(stamp !== undefined ? { stamp } : {}),
    ...(linesSignature !== undefined ? { linesSignature } : {}),
  };
  // Only a read that asked for every result it lacked is kept: a look that asked for nothing
  // may be missing a result the engine would have asked for.
  if (algorithmsOf(spec).every(start)) cache.memberships.set(groupingSpecKey(spec), entry);
  return entry;
};

const resultFor = (
  brain: GraphologyBrain,
  query: GroupingQuery,
  queries: readonly NamedQuery[]
): GroupingResult => {
  const cache = cacheFor(brain);
  const spec: GroupingSpec = {
    keys: query.producer.keys,
    ...(query.producer.scope ? { scope: query.producer.scope } : {}),
  };
  const { membership, stamp } = groupingMembershipFor(brain, spec, { queries });
  const key = `${query.id}\u0000${query.handle}\u0000${groupingSpecKey(query.producer)}`;
  const cached = cache.results.get(key);
  if (cached && cached.membership === membership) return cached.result;
  const result: GroupingResult = {
    ...membership,
    queryId: query.id,
    handle: query.handle,
    spec,
    ...(stamp !== undefined ? { algorithmStamp: stamp } : {}),
  };
  cache.results.set(key, { membership, result });
  return result;
};

/**
 * The active Groupings, synchronously. The same object comes back while neither the topology
 * nor the Grouping lines that hold a switch change, so callers can compare by reference.
 */
export const getActiveGroupings = (
  brain: GraphologyBrain = useGraphStore.getState().brain,
  queries: readonly NamedQuery[] = useNamedQueryStore.getState().queries
): ActiveGroupings => {
  const holders = groupingFlagHolders(queries);
  if (!holders.arrange && !holders.outline) return NO_ACTIVE_GROUPINGS;
  const arrange = holders.arrange ? resultFor(brain, holders.arrange, queries) : undefined;
  const outline =
    holders.outline === holders.arrange
      ? arrange
      : holders.outline
        ? resultFor(brain, holders.outline, queries)
        : undefined;
  const cache = cacheFor(brain);
  if (cache.active && cache.active.arrange === arrange && cache.active.outline === outline) {
    return cache.active;
  }
  cache.active = {
    ...(arrange ? { arrange } : {}),
    ...(outline ? { outline } : {}),
  };
  return cache.active;
};
