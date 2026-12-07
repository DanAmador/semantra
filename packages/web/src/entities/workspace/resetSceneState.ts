import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { useRecentNodesStore } from "@/features/command-palette/recentNodes";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useLabelStore } from "@/shared/store/labelStore";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";

// Clears transient, scene-scoped stores not part of the serialized workspace doc, so
// re-hydrating (`scene = f(dataSources, queries)`) doesn't leak the prior workspace's node
// ids into the new scene. Not touched: hover state, camera, simulation config, panels, dev mode.
export const resetTransientSceneState = (): void => {
  const selection = useSelectionStore.getState();
  selection.clear("all");
  selection.setInspectedNodeId(null);
  selection.clearDragNodes();

  useRecentNodesStore.getState().clear();
  useLabelStore.getState().clear();

  useInteractivePathStore.getState().reset();

  useProjectionFocusStore.getState().clearAllSources();

  useOntologyPreviewStore.getState().clearAll();
};
