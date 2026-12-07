import { useMemo, useReducer } from "react";
import { useShallow } from "zustand/react/shallow";

import { useGraphStore , useGraphEvents } from "@/entities/brain/store";

const shouldRefreshCounts = (attributes?: object) => {
  if (!attributes) {
    return false;
  }

  return "active" in attributes || "type" in attributes;
};

const shouldRefreshCountsFromHints = (hints?: { attributes?: unknown[] }) => {
  const attrs = hints?.attributes;
  if (!attrs) {
    // No hints means "everything may have changed" — refresh to be safe.
    return true;
  }

  return attrs.includes("active") || attrs.includes("type");
};

export const useOntologyCounts = () => {
  const { brain } = useGraphStore(
    useShallow((state) => ({ brain: state.brain }))
  );
  const [revision, bumpRevision] = useReducer((value: number) => value + 1, 0);

  useGraphEvents({
    nodeAdded: () => bumpRevision(),
    nodeDropped: () => bumpRevision(),
    edgeAdded: () => bumpRevision(),
    edgeDropped: () => bumpRevision(),
    cleared: () => bumpRevision(),
    edgesCleared: () => bumpRevision(),
    nodeAttributesUpdated: (payload) => {
      if (shouldRefreshCounts(payload.attributes)) {
        bumpRevision();
      }
    },
    edgeAttributesUpdated: (payload) => {
      if (shouldRefreshCounts(payload.attributes)) {
        bumpRevision();
      }
    },
    // Bulk paints (updateEachNode/updateEachEdge) only emit these each* events with
    // hints.attributes, never the per-item events above; needed or active-counts go stale.
    eachNodeAttributesUpdated: (payload) => {
      if (shouldRefreshCountsFromHints(payload.hints)) {
        bumpRevision();
      }
    },
    eachEdgeAttributesUpdated: (payload) => {
      if (shouldRefreshCountsFromHints(payload.hints)) {
        bumpRevision();
      }
    },
  });

  return useMemo(() => {
    void revision;
    return brain.getCounts();
  }, [brain, revision]);
};
