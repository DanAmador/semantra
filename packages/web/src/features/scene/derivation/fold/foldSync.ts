import { groupingMembershipFor, groupingRungsFor } from "../groupings/activeGroupings";
import type { GroupingMembership } from "../groupings/groupingMembership";

import { foldHierarchyFor, isCommunitiesAlone, sameFoldHierarchy, type FoldHierarchy } from "./foldHierarchy";
import { EMPTY_FOLD_PLAN, foldPlan, type FoldExclusions, type FoldPlan } from "./foldPlan";
import { foldPlanOf, publishFoldPlan } from "./foldPlanStore";
import { releaseOpenedGroups } from "./foldRelease";
import { foldSourceOf } from "./foldSource";


import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import type { GroupingFold, GroupingSpec } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";

/**
 * The derivation's half of the fold (ticket semantra/supernodes/044): read the live Grouping
 * line's `fold`, work the plan out, write the fold marks on the brain's nodes and publish the
 * plan for the hide query and the projection's overlay. Called by `useDerivationSync.recompute`
 * and nothing else (AGENTS.md rule 4: the derivation is the only painter of derived attributes).
 *
 * `scene = f(sources, queries)` holds: the marks, the hide and the fold links are a pure function
 * of the source graph, the live line's `fold` and the algorithm result for that graph.
 */

/** The four marks `writeFoldMarks` owns on a node. All are paint keys (core `PAINT_ATTRIBUTE_KEYS`). */
const FOLD_MARKS = ["foldedInto", "foldMemberCount", "foldGroupId", "foldRung"] as const;

/** The live line's fold and the spec it folds, when the line is on and folds anything. */
export const liveFoldOf = (
  queries: readonly NamedQuery[]
): { spec: GroupingSpec; fold: GroupingFold } | null => {
  const line = liveGroupingLine(queries);
  if (!line || line.enabled === false || !line.producer.fold) return null;
  const { keys, scope } = line.producer;
  return { spec: { keys, ...(scope ? { scope } : {}) }, fold: line.producer.fold };
};

let lastHierarchy: {
  membership: GroupingMembership;
  rungs: ReturnType<typeof groupingRungsFor>;
  communities: boolean;
  hierarchy: FoldHierarchy;
} | null = null;

/**
 * The hierarchy of the spec's Groups, memoised on the membership and the Louvain levels it read.
 * The derivation's own, and the one the Scene menu's rung count and the territories' nested
 * Groups read, so all three agree on the rungs.
 */
export const foldHierarchyOf = (
  brain: GraphologyBrain,
  spec: GroupingSpec,
  queries: readonly NamedQuery[]
): { membership: GroupingMembership; hierarchy: FoldHierarchy } => {
  const { membership } = groupingMembershipFor(brain, spec, { queries });
  const communities = isCommunitiesAlone(spec.keys);
  const rungs = communities ? groupingRungsFor(brain, spec) : null;
  if (lastHierarchy && lastHierarchy.membership === membership && lastHierarchy.rungs === rungs && lastHierarchy.communities === communities) {
    return { membership, hierarchy: lastHierarchy.hierarchy };
  }
  const built = foldHierarchyFor(spec.keys, membership, rungs);
  // A topology bump that left the Groups as they were (a property edit) keeps the hierarchy, so the
  // plan's memo holds and the projection keeps its fold links.
  const hierarchy = lastHierarchy && sameFoldHierarchy(lastHierarchy.hierarchy, built) ? lastHierarchy.hierarchy : built;
  lastHierarchy = { membership, rungs, communities, hierarchy };
  return { membership, hierarchy };
};

/** What the derivation holds between ticks: the plan last written, and the brain it was written to. */
export interface FoldTracking {
  brain: GraphologyBrain | null;
  plan: FoldPlan;
}

export const NO_FOLD_TRACKING: FoldTracking = { brain: null, plan: EMPTY_FOLD_PLAN };

/** Hub, Group and rung of every hub, and the hub of every hidden member: the marks a plan wants. */
const writeFoldMarks = (brain: GraphologyBrain, plan: FoldPlan): void => {
  brain.updateEachNode(
    (id, attrs) => {
      const hub = plan.hubs.get(id);
      const into = plan.hubOf.get(id);
      if (hub) {
        if (
          attrs.foldMemberCount === hub.members.length &&
          attrs.foldGroupId === hub.groupId &&
          attrs.foldRung === hub.rung &&
          attrs.foldedInto === undefined
        ) {
          return attrs;
        }
        const { foldedInto: _into, ...rest } = attrs;
        return { ...rest, foldMemberCount: hub.members.length, foldGroupId: hub.groupId, foldRung: hub.rung };
      }
      if (into !== undefined) {
        if (attrs.foldedInto === into && attrs.foldMemberCount === undefined && attrs.foldGroupId === undefined) return attrs;
        const { foldMemberCount: _count, foldGroupId: _group, foldRung: _rung, ...rest } = attrs;
        return { ...rest, foldedInto: into };
      }
      // Not folded: no mark left behind, so Expand gives back exactly the attributes it started with.
      if (
        attrs.foldedInto === undefined &&
        attrs.foldMemberCount === undefined &&
        attrs.foldGroupId === undefined &&
        attrs.foldRung === undefined
      ) {
        return attrs;
      }
      const { foldedInto: _into, foldMemberCount: _count, foldGroupId: _group, foldRung: _rung, ...rest } = attrs;
      return rest as typeof attrs;
    },
    { attributes: [...FOLD_MARKS] }
  );
};

/**
 * Works out the plan for the live line's fold, writes its marks when it changed and publishes it.
 * A result still on its way (`pending`) folds nothing the first time and keeps the last plan on a
 * refresh, so a Group never blinks out while its algorithm runs again.
 */
export const syncFold = (
  brain: GraphologyBrain,
  queries: readonly NamedQuery[],
  tracking: FoldTracking,
  hiddenByOthers: () => FoldExclusions = () => ({})
): FoldTracking => {
  const fresh = tracking.brain !== brain;
  const held = fresh ? EMPTY_FOLD_PLAN : tracking.plan;
  const live = liveFoldOf(queries);
  let next = EMPTY_FOLD_PLAN;
  let excluded: FoldExclusions = {};
  if (live) {
    const { membership, hierarchy } = foldHierarchyOf(brain, live.spec, queries);
    if (membership.pending === "refresh") return tracking;
    excluded = hiddenByOthers();
    next = foldPlan(foldSourceOf(brain), hierarchy, live.fold, excluded);
  }
  if (next === held && !fresh) return tracking;
  // A brain not seen before may carry marks a fold left (the hook was remounted after one): written
  // from the plan, so an empty plan clears them. Elsewhere only a changed plan writes.
  if (next !== held || fresh) writeFoldMarks(brain, next);
  publishFoldPlan(brain, next);
  // A Group that opened: its members come back around the hub (a brain not seen before opens nothing).
  // With the fold gone entirely nothing was worked out above, so what other Queries hide is read now.
  if (!fresh && next !== held && held.hubOf.size > 0) {
    releaseOpenedGroups(held, next, (live ? excluded : hiddenByOthers()).nodes);
  }
  return { brain, plan: next };
};

/** Forgets what was tracked, as the brain clears; the marks went with its nodes. */
export const clearFoldTracking = (brain: GraphologyBrain): FoldTracking => {
  publishFoldPlan(brain, EMPTY_FOLD_PLAN);
  return NO_FOLD_TRACKING;
};

/**
 * A hidden member's painted state lights its hub: the ids with the hub of every member among them
 * that hides behind one. Applied to what is hovered, selected, a path stop or labelled, never to
 * what is dimmed. Reads the marks `writeFoldMarks` wrote this tick.
 */
export const withHubs = (brain: GraphologyBrain, ids: Set<string>): Set<string> => {
  const { hubOf } = foldPlanOf(brain);
  if (ids.size === 0 || hubOf.size === 0) return ids;
  let mapped: Set<string> | null = null;
  for (const id of ids) {
    const hub = hubOf.get(id);
    if (hub !== undefined) (mapped ??= new Set(ids)).add(hub);
  }
  return mapped ?? ids;
};

/**
 * Whether the fold keeps a node out of the orphans Prune orphans hides: a hub holds its Group,
 * and a node a fold link ends at is linked through that link though its own source links go to
 * hidden members.
 */
export const foldKeepsNode = (brain: GraphologyBrain, id: string): boolean => foldPlanOf(brain).linked.has(id);
