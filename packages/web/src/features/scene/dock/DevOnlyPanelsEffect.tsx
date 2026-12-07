import { useEffect } from "react";

import { closePanelById } from "./panelCommands";
import { DEV_ONLY_PANEL_IDS } from "./panelIds";

import { useDevModeStore } from "@/shared/config/devMode";

/** Turning dev mode off closes the Panels only dev mode offers (spec R28), through the seam, in either shell. */
export const DevOnlyPanelsEffect = () => {
  const devMode = useDevModeStore((state) => state.devMode);

  useEffect(() => {
    if (devMode) return;
    for (const id of DEV_ONLY_PANEL_IDS) closePanelById(id);
  }, [devMode]);

  return null;
};
