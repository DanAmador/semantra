import type { GroupCount } from "./consoleCopy";
import { regionCount } from "./legendRows";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { groupingSpecKey, type GroupingAlgorithm, type GroupingSpec } from "@/entities/query/model/grouping";
import { groupingMembershipFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { hasQueriesKey } from "@/features/scene/derivation/groupings/groupingQueryLines";

/**
 * How many Groups a spec would make on the current graph, for the key menus ("community · 28
 * groups"), like the prototype's option counts. Computed with the engine's own membership
 * (`groupingMembershipFor`, which caches it too), only when a menu asks, and cached per brain and
 * topology version, so reopening a menu is free and a paint never recomputes.
 *
 * An algorithm key (#126) needs its result, computed on the grouping Worker. Components and k-core
 * are linear in the links, so a menu asks for them; Louvain costs more, so a menu or a switched-off
 * line never starts it, and counts it once something else ran it (its Grouping turned on). Before
 * any result the count is `"counting"` (a quiet "not counted yet"). After a graph change the last
 * result counts until the new one lands, and for a Louvain nobody runs it stays that count: a
 * number shown last time is shown again, never a count that waits forever.
 * `useGroupingAlgorithmRevision` re-reads it when a result lands.
 */
const COUNTED_ON_ASK: ReadonlySet<GroupingAlgorithm> = new Set(["components", "k-core"]);

interface CountCache {
  version: number;
  counts: Map<string, number>;
}

const caches = new WeakMap<GraphologyBrain, CountCache>();

const cacheFor = (brain: GraphologyBrain): CountCache => {
  const cached = caches.get(brain);
  if (cached && cached.version === brain.topologyVersion) return cached;
  const fresh: CountCache = { version: brain.topologyVersion, counts: new Map() };
  caches.set(brain, fresh);
  return fresh;
};

/** The territories the spec would draw: the distinct innermost Groups (see `regionCount`). */
export const groupingRegionCount = (brain: GraphologyBrain, spec: GroupingSpec): GroupCount => {
  const cache = cacheFor(brain);
  const key = groupingSpecKey(spec);
  // A `queries` key's count follows the query lines, not only the graph: never kept here, the
  // membership behind it is cached (and keyed by the lines) already.
  const kept = !hasQueriesKey(spec);
  const known = kept ? cache.counts.get(key) : undefined;
  if (known !== undefined) return known;
  const { membership } = groupingMembershipFor(brain, spec, { start: (algorithm) => COUNTED_ON_ASK.has(algorithm) });
  if (membership.pending === "first") return "counting";
  const count = regionCount(membership);
  // Kept only when it counts this graph: a stale result's count changes when the new one lands.
  if (kept && !membership.pending) cache.counts.set(key, count);
  return count;
};
