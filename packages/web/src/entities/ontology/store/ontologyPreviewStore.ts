import { create } from "zustand";

import {
  normalizeStringSetInput,
  stringSetsEqual,
} from "@/shared/lib/stringSets";

interface OntologyPreviewStoreState {
  previewedNodeIds: Set<string>;
  previewedEdgeKeys: Set<string>;
  highlightedEdgeKeys: Set<string>;
  setPreview: (
    nodeIds: string | string[] | Set<string> | null | undefined,
    edgeKeys: string | string[] | Set<string> | null | undefined
  ) => void;
  setHighlightedEdges: (
    edgeKeys: string | string[] | Set<string> | null | undefined
  ) => void;
  clearPreview: () => void;
  clearAll: () => void;
}

export const useOntologyPreviewStore = create<OntologyPreviewStoreState>()(
  (set, get) => ({
    previewedNodeIds: new Set<string>(),
    previewedEdgeKeys: new Set<string>(),
    highlightedEdgeKeys: new Set<string>(),
    setPreview: (nodeIds, edgeKeys) => {
      const nextNodeIds = normalizeStringSetInput(nodeIds);
      const nextEdgeKeys = normalizeStringSetInput(edgeKeys);
      const { previewedNodeIds, previewedEdgeKeys } = get();

      const nodesUnchanged = stringSetsEqual(previewedNodeIds, nextNodeIds);
      const edgesUnchanged = stringSetsEqual(previewedEdgeKeys, nextEdgeKeys);

      if (nodesUnchanged && edgesUnchanged) {
        return;
      }

      set({
        previewedNodeIds: nextNodeIds,
        previewedEdgeKeys: nextEdgeKeys,
      });
    },
    setHighlightedEdges: (edgeKeys) => {
      const nextEdgeKeys = normalizeStringSetInput(edgeKeys);
      const { highlightedEdgeKeys } = get();

      if (stringSetsEqual(highlightedEdgeKeys, nextEdgeKeys)) {
        return;
      }

      set({
        highlightedEdgeKeys: nextEdgeKeys,
      });
    },
    clearPreview: () => {
      const { previewedNodeIds, previewedEdgeKeys } = get();
      if (previewedNodeIds.size === 0 && previewedEdgeKeys.size === 0) {
        return;
      }
      set({
        previewedNodeIds: new Set<string>(),
        previewedEdgeKeys: new Set<string>(),
      });
    },
    clearAll: () => {
      const { previewedNodeIds, previewedEdgeKeys, highlightedEdgeKeys } =
        get();
      if (
        previewedNodeIds.size === 0 &&
        previewedEdgeKeys.size === 0 &&
        highlightedEdgeKeys.size === 0
      ) {
        return;
      }
      set({
        previewedNodeIds: new Set<string>(),
        previewedEdgeKeys: new Set<string>(),
        highlightedEdgeKeys: new Set<string>(),
      });
    },
  })
);
