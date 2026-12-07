import { useCallback, useEffect } from "react";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphEvents } from "@/entities/brain/store";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";

// Centrality-driven visual salience (hub scale): paints a `salience` value in [0,1] onto the top-K pagerank hubs so `writeNodeInstance` can scale them up. Topology-derived (not a NamedQuery), recomputed only on `structuralChange`, and painted as a PAINT attribute so it doesn't bump `topologyVersion`.

/** How many top hubs receive a non-zero salience. */
export const SALIENCE_TOP_K = 12;

// Below this node count, hub scaling adds visual noise and isn't worth the metrics compute, so salience is cleared to 0 everywhere.
export const SALIENCE_MIN_ORDER = 20;

const EPSILON = 1e-6;

interface UseSalienceSyncOptions {
  brain: GraphologyBrain;
}

/** Below SALIENCE_MIN_ORDER, returns an empty map (everything resets to 0); otherwise the
 * top-K pagerank hubs get a rank-normalized salience in (0, 1], all others get 0. */
export const computeSalienceTargets = (
  brain: GraphologyBrain
): Map<string, number> => {
  const targets = new Map<string, number>();
  if (brain.graph.order < SALIENCE_MIN_ORDER) {
    return targets;
  }

  const hubs = brain.getTopHubs("pagerank", SALIENCE_TOP_K);
  const k = hubs.length;
  hubs.forEach((nodeId, index) => {
    // Rank-based normalization: top hub = 1, descending to 1/k for the last hub.
    targets.set(nodeId, (k - index) / k);
  });
  return targets;
};

export const useSalienceSync = ({ brain }: UseSalienceSyncOptions) => {
  const recompute = useCallback(() => {
    const targets = computeSalienceTargets(brain);

    // One bulk pass; return a fresh object only where salience changes, same-ref
    // otherwise so graphology emits no spurious diffs.
    brain.mutate.updateEachNode(
      (id, attrs) => {
        const next = targets.get(id) ?? 0;
        const prev = attrs.salience ?? 0;
        if (Math.abs(next - prev) < EPSILON) return attrs;
        return { ...attrs, salience: next };
      },
      { attributes: ["salience"] }
    );
  }, [brain]);

  // Salience only depends on topology; recompute on structural change, never on a paint tick.
  // An ingest adds its graph one node and one edge at a time, each its own event, and ranking
  // is a whole-graph PageRank: coalesce into one recompute per frame, or a large import ranks
  // once per edge (quadratic; a 5k-part CAD assembly froze the tab).
  const coalescedRecompute = useCoalescedCallback(recompute);
  useGraphEvents({ structuralChange: coalescedRecompute });

  // Initial paint for whatever topology is already loaded at mount.
  useEffect(() => {
    recompute();
  }, [recompute]);
};
