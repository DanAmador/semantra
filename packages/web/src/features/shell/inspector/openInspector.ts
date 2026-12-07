import { openPanel } from "@/features/scene/dock/panelCommands";

/** The inspector is the (renamed) Node Details Panel. */
export const INSPECTOR_PANEL_ID = "node-details" as const;

/**
 * Open the full inspector for the selection: from the selection chip's Inspect
 * button, the I key, or right-click → Explore. Selection alone never opens it
 * (owner rule: selection stays lightweight). Idempotent; brings the inspector
 * tab to the front and unfolds its group.
 */
export const openInspector = (): void => {
  openPanel(INSPECTOR_PANEL_ID);
};
