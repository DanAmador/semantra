import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  classifyResidency,
  type NodeResidency,
} from "@/entities/brain/model/nodeResidency";
import type {
  NamedQuery,
  NamedQueryStatus,
} from "@/entities/query/model/namedQuery";

/**
 * Dev-only orphan sweep enforcing the single-lever invariant: every brain node
 * must be attributable to an enabled NamedQuery, else it's a stale write that
 * skipped the query layer. One bucketed pass over `sourceIndex`, not `forEachNode`.
 */

/**
 * Mirror of `sceneDataSourceStore.ts`'s private `compoundSourceId`
 * (`${sourceId}:${discriminator}`) — must match byte-for-byte or the sweep
 * will mis-attribute every materialized bucket.
 */
const compoundSourceId = (sourceId: string, discriminator: string): string =>
  `${sourceId}:${discriminator}`;

/** A NamedQuery is a valid owner unless it has been explicitly toggled off. */
const isEnabled = (nq: NamedQuery): boolean => nq.enabled !== false;

interface OwnedBucket {
  queryIds: Set<string>;
  anyPending: boolean;
}

/**
 * Reconstruct, per compound source key, which enabled queries own it, exactly
 * as `despawn`/`respawn` reconstruct the keys they tear down and rebuild. Stays
 * pure: the "pending" in-flight signal is threaded in as `runningHandles`.
 */
const buildOwnershipIndex = (
  queries: NamedQuery[],
  status: Record<string, NamedQueryStatus>,
  runningHandles: ReadonlySet<string>
): Map<string, OwnedBucket> => {
  const owned = new Map<string, OwnedBucket>();

  const claim = (key: string, queryId: string, pending: boolean) => {
    const bucket = owned.get(key);
    if (bucket) {
      bucket.queryIds.add(queryId);
      bucket.anyPending = bucket.anyPending || pending;
    } else {
      owned.set(key, { queryIds: new Set([queryId]), anyPending: pending });
    }
  };

  for (const nq of queries) {
    if (!isEnabled(nq)) continue;

    // A compound query's children materialize under their own handle/id — the
    // parent status holds no materializations. Attribute each child's buckets
    // to the child id (despawn's discriminator); pending rolls up from either.
    if (nq.producer.kind === "compound") {
      const parentPending = runningHandles.has(nq.handle);
      for (const child of nq.producer.children) {
        if (!isEnabled(child)) continue;
        const childStatus = status[child.handle];
        const pending = parentPending || runningHandles.has(child.handle);
        for (const mat of childStatus?.materializations ?? []) {
          claim(compoundSourceId(mat.sourceId, child.id), child.id, pending);
        }
      }
      continue;
    }

    const nqStatus = status[nq.handle];
    const pending = runningHandles.has(nq.handle);
    for (const mat of nqStatus?.materializations ?? []) {
      claim(compoundSourceId(mat.sourceId, nq.id), nq.id, pending);
    }
  }

  return owned;
};

/**
 * Classify every node in `sourceIndex` (one pass) and return the ids that are
 * orphans under the single-lever invariant. `brain` distinguishes a stale
 * index entry pointing at an already-dropped node (`absent`, not orphan).
 */
export const findOrphanNodes = (
  brain: GraphologyBrain,
  queries: NamedQuery[],
  status: Record<string, NamedQueryStatus>,
  sourceIndex: Map<string, Set<string>>,
  runningHandles: ReadonlySet<string>
): string[] => {
  const owned = buildOwnershipIndex(queries, status, runningHandles);
  const orphans: string[] = [];
  const seen = new Set<string>();

  for (const [sourceKey, nodeIds] of sourceIndex) {
    const bucket = owned.get(sourceKey);
    const owningQueryIds = bucket ? Array.from(bucket.queryIds) : [];
    const anyOwnerPending = bucket?.anyPending ?? false;

    for (const nodeId of nodeIds) {
      if (seen.has(nodeId)) continue;
      seen.add(nodeId);

      const residency: NodeResidency = classifyResidency(nodeId, {
        inBrain: brain.graph.hasNode(nodeId),
        owningQueryIds,
        anyOwnerPending,
      });
      if (residency === "orphan") orphans.push(nodeId);
    }
  }

  return orphans;
};

/**
 * Coalesced dev-only scheduler for {@link findOrphanNodes}: microtask-debounces
 * a burst of despawn/removeSource calls into a single trailing sweep. The
 * caller supplies a thunk resolving live inputs plus an `onOrphans` sink,
 * wired in from `sceneDataSourceStore.ts` behind a `devMode` gate.
 */
export interface OrphanSweepInputs {
  brain: GraphologyBrain;
  queries: NamedQuery[];
  status: Record<string, NamedQueryStatus>;
  sourceIndex: Map<string, Set<string>>;
  /** Normalized handles in flight — from `queryRunStore.getState().runningHandles`. */
  runningHandles: ReadonlySet<string>;
}

let sweepScheduled = false;

export const scheduleOrphanSweep = (
  resolve: () => OrphanSweepInputs,
  onOrphans: (ids: string[]) => void
): void => {
  if (sweepScheduled) return;
  sweepScheduled = true;
  queueMicrotask(() => {
    sweepScheduled = false;
    const { brain, queries, status, sourceIndex, runningHandles } = resolve();
    const ids = findOrphanNodes(brain, queries, status, sourceIndex, runningHandles);
    if (ids.length > 0) onOrphans(ids);
  });
};
