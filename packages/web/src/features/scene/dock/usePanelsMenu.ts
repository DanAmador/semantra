import { closePanelById, isPanelVisibleNow, openPanel, useOpenPanelIds } from "./panelCommands";
import { isPanelOffered, listPanels, type PanelDefinition, type PanelId } from "./panelRegistry";

import { useDevModeStore } from "@/shared/config/devMode";

/**
 * The offered Panels with their open state, for the Panel pickers (`PanelList`) and the Scene's
 * right-click list (spec §6). `isOpen` is the check mark; `toggle` closes only a Panel on screen, and
 * brings one open behind another tab (or folded, or in a lowered sheet) to the front.
 */
export const usePanelsMenu = (): {
  panels: PanelDefinition[];
  isOpen: (id: PanelId) => boolean;
  toggle: (id: PanelId) => void;
} => {
  const devMode = useDevModeStore((state) => state.devMode);
  const openIds = useOpenPanelIds();
  const all = listPanels();
  const panels = all.filter((panel) => isPanelOffered(panel, devMode));
  const isOpen = (id: PanelId): boolean => openIds.includes(id);
  const toggle = (id: PanelId): void => (isPanelVisibleNow(id) ? closePanelById(id) : openPanel(id));
  return { panels, isOpen, toggle };
};
