import { useEffect } from "react";

import type { BatchedEdgesMaterial } from "../BatchedEdgesMaterial";
import { useEdgeGroupStore } from "../edgeGroups";

import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { selectPathFocus } from "@/features/scene/derivation/pathFocus";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";

/**
 * Points the link shader at what the viewer is pointing at: the Scene's one preview (Blueprint, the
 * Filters legend, a query row, the palette all write it) and a Group pointed at (a legend row or
 * territory, published by the territories layer). Links at rest drop back while either is
 * set; the links of a pointed Group lift. While a path is shown (#237), the links off its route,
 * which the path focus query dims, keep `PATH_FOCUS_LINK_FADE` of their rest look. A node selection
 * reuses that fade (ticket 138), so its links fade the same way.
 * ponytail: a drag alone or a pinned selection layer with nothing selected keeps the full dim look.
 */
export const useEdgeFocus = (material: BatchedEdgesMaterial) => {
  useEffect(() => {
    const apply = () => {
      const { previewedNodeIds, previewedEdgeKeys } = useOntologyPreviewStore.getState();
      const previewing = previewedNodeIds.size > 0 || previewedEdgeKeys.size > 0;
      material.setFocus(previewing, useEdgeGroupStore.getState().focus);
      material.setPathFocus(
        selectPathFocus(useNamedQueryStore.getState().queries) || useSelectionStore.getState().nodes.size > 0,
      );
      renderQueue.requestFrame("edge-focus");
    };
    apply();
    const stops = [
      useOntologyPreviewStore.subscribe(apply),
      useEdgeGroupStore.subscribe(apply),
      useNamedQueryStore.subscribe((state, previous) => {
        if (state.queries !== previous.queries) apply();
      }),
      useSelectionStore.subscribe((state, previous) => {
        if (state.nodes !== previous.nodes) apply();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [material]);
};
