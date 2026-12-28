
import { resolvePreviewEdgeKeys } from "./resolvePreviewEdges";
import type { QueryListItem } from "./useQueryRegistry";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { queryOwnedPreviewForQuery } from "@/features/scene/derivation/previewEdgeKeys";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

const CLEAR_DELAY_MS = 120;

/** One cancellation-safe coordinator for registry-row scene preview. */
export const createQueryRowPreview = () => {
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelClear = () => {
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = undefined;
  };
  return {
    enter(item: QueryListItem) {
      cancelClear();
      // Edge discovery is optional enrichment; it must never suppress the node preview.
      let edgeKeys: string[] = [];
      const ownedPreview = queryOwnedPreviewForQuery(item.id);
      try {
        edgeKeys = ownedPreview?.edgeKeys ?? resolvePreviewEdgeKeys(item, useGraphStore.getState().brain);
      } catch {
        // A stale/partially-reconciled graph can lack the edge API briefly.
        // The preview query still highlights the resolved nodes.
      }
      useOntologyPreviewStore.getState().setPreview(ownedPreview?.nodeIds ?? item.nodeIds, edgeKeys);
    },
    leave() {
      cancelClear();
      clearTimer = setTimeout(() => useOntologyPreviewStore.getState().clearPreview(), CLEAR_DELAY_MS);
    },
    dispose() {
      cancelClear();
      useOntologyPreviewStore.getState().clearPreview();
    },
  };
};
