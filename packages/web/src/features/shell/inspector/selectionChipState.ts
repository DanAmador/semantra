import { usePanelVisible } from "@/features/scene/dock/panelCommands";
import { useInspectedNodeDetails, type DetailNode } from "@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails";
import { INSPECTOR_PANEL_ID } from "@/features/shell/inspector/openInspector";

/**
 * The selection chip's state, for the desktop slot and the phone slot: which selected node to show,
 * and whether to show it (something in the Scene is selected and the Inspector is not on screen).
 * Reads the Panel seam, so the phone sheet and the dock answer alike.
 */
export const useSelectionChipState = (): { show: boolean; activeNode: DetailNode | null; selectedCount: number } => {
  const { selectedNodes, activeNode } = useInspectedNodeDetails();
  const inspectorVisible = usePanelVisible(INSPECTOR_PANEL_ID);
  return { show: activeNode !== null && !inspectorVisible, activeNode, selectedCount: selectedNodes.length };
};
