import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import {
  SINK_QUERY_ID_PREFIX,
  semanticSinkQueryResultId,
} from "@/entities/query/model/sinkResultId";
import { previewEdgeKeysForQuery } from "@/features/scene/derivation/previewEdgeKeys";

// Hover-preview for a semantic sink: a sink is 1:1 with its synthesized NamedQuery (`sink:<sinkId>` -> `named:sink:<sinkId>`), so hovering it previews the same result nodes/edges as hovering that query's registry row, via ontologyPreviewStore.

// Ownership-checked so a stale pointer-out (or unmount) from one sink can never wipe a preview another sink (or a hovered query row) has since set.
let hoveredSinkId: string | null = null;

export const previewSemanticSink = (sinkId: string): void => {
  const nodeIds = [...queryResultNodeIds(semanticSinkQueryResultId(sinkId))];
  if (nodeIds.length === 0) return;
  let edgeKeys: string[] = [];
  try {
    edgeKeys = previewEdgeKeysForQuery(
      `${SINK_QUERY_ID_PREFIX}${sinkId}`,
      nodeIds,
      useGraphStore.getState().brain
    );
  } catch {
    // Never let edge resolution suppress the node preview.
    edgeKeys = [];
  }
  hoveredSinkId = sinkId;
  useOntologyPreviewStore.getState().setPreview(nodeIds, edgeKeys);
};

export const clearSemanticSinkPreview = (sinkId: string): void => {
  if (hoveredSinkId !== sinkId) return;
  hoveredSinkId = null;
  useOntologyPreviewStore.getState().clearPreview();
};
