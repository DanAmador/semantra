import { resolveTerritoryGroups, type TerritoryGrouping, type TerritoryNodeInput } from "./territoryGroups";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  wholeGraphAlgorithmRead,
  wholeGraphAlgorithmStamp,
} from "@/features/scene/derivation/groupings/activeGroupings";
import {
  groupingAlgorithmResults,
  type AlgorithmRead,
  type GroupingAlgorithmResults,
} from "@/features/scene/derivation/groupings/groupingAlgorithmResults";

/**
 * The scene's community groups, numbered: the inspector names a node's group
 * from them ("Group N of M") when no Grouping outlines the scene. Territories
 * drew these until #124; they, and the inspector when something is outlined,
 * now follow the Outline Grouping (`outlineTerritories.ts`).
 */
export interface SceneGroups extends TerritoryGrouping {
  topologyVersion: number;
  /**
   * Louvain numbers some nodes and its result for this graph has not landed from the grouping
   * Worker yet: no groups before the first, the last graph's meanwhile (a node it never saw is
   * in none). A read of the numbering then says it is still looking, never "None".
   */
  pending: boolean;
}

interface CacheEntry {
  groups: SceneGroups;
  /** The stamp of the Louvain result the build read, if it needed one: a landing changes it. */
  louvainStamp: string | null;
}

const cache = new WeakMap<GraphologyBrain, CacheEntry>();

const NO_ASSIGNMENTS: ReadonlyMap<string, number> = new Map();

/**
 * The scene's groups for `brain`, memoised on `topologyVersion` and, when Louvain numbers some
 * nodes, on its result.
 *
 * Louvain runs on the grouping Worker (#126, #185), never here: this reads the whole graph's
 * result, the one a `group by louvain` line reads, which asks for it when it is missing or
 * stale and carries it across a version bump that left the graph as it was (a label enriched
 * on hover). A caller re-reads when a result lands (`useGroupingAlgorithmRevision`). Grouping
 * by the `community` property is always recomputed (it is cheap) and asks for nothing.
 */
export const getSceneGroups = (
  brain: GraphologyBrain,
  { results = groupingAlgorithmResults }: { results?: GroupingAlgorithmResults } = {},
): SceneGroups => {
  const cached = cache.get(brain);
  const version = brain.topologyVersion;
  if (
    cached &&
    cached.groups.topologyVersion === version &&
    (cached.louvainStamp === null || cached.louvainStamp === wholeGraphAlgorithmStamp(brain, "louvain", results))
  ) {
    return cached.groups;
  }

  const nodes: TerritoryNodeInput[] = [];
  brain.graph.forEachNode((id, attrs) => {
    nodes.push({ id, properties: attrs.properties, sourceId: attrs.sourceId });
  });

  let louvain: AlgorithmRead | null = null;
  const grouping = resolveTerritoryGroups(nodes, {
    source: "community",
    louvain: () => {
      louvain = wholeGraphAlgorithmRead(brain, "louvain", results);
      return louvain.values ?? NO_ASSIGNMENTS;
    },
  });
  const read = louvain as AlgorithmRead | null;

  const groups: SceneGroups = {
    ...grouping,
    topologyVersion: version,
    pending: read !== null && !read.current && read.error === undefined,
  };
  cache.set(brain, { groups, louvainStamp: read?.stamp ?? null });
  return groups;
};
