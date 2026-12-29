import { openPanel } from "@/features/scene/dock/panelCommands";
import { INSPECTOR_PANEL_ID } from "@/features/scene/dock/panelIds";

export { INSPECTOR_PANEL_ID };

/**
 * Open the full inspector for the selection: from the selection chip's Inspect
 * button, the I key, or right-click → Explore. Selection alone never opens it
 * (owner rule: selection stays lightweight). Idempotent; brings the inspector
 * tab to the front and unfolds its group.
 */
export const openInspector = (): void => {
  openPanel(INSPECTOR_PANEL_ID);
};
