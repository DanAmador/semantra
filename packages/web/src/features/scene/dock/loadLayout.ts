import type { DockviewApi } from "dockview-react";

import { filterLayout, SCENE_PANEL_ID } from "./layoutFilter";
import { holdTabTitles } from "./tabTitles";

const EDGE_POSITIONS = ["left", "right", "top", "bottom"] as const;

/** The Scene panel exists, its group is locked (edges still take drops, R1), headerless, always rendered. */
export const ensureSceneGroup = (api: DockviewApi): void => {
  const scene =
    api.getPanel(SCENE_PANEL_ID) ??
    api.addPanel({ id: SCENE_PANEL_ID, component: SCENE_PANEL_ID, title: "Scene", renderer: "always" });
  scene.group.locked = true;
  scene.group.header.hidden = true;
};

/** Every Panel but the Scene, and any edge group, gone. The Scene panel itself is never touched. */
export const clearPanels = (api: DockviewApi): void => {
  for (const panel of [...api.panels]) {
    if (panel.id !== SCENE_PANEL_ID) api.removePanel(panel);
  }
  for (const position of EDGE_POSITIONS) {
    if (api.getEdgeGroup(position)) api.removeEdgeGroup(position);
  }
  ensureSceneGroup(api);
};

/**
 * Load a kept Layout: filtered against what this build offers first (a Panel it lacks is dropped
 * silently), reusing the panels already there so the Scene panel stays. False when it could not
 * be loaded; the caller builds a preset then.
 */
export const loadLayoutJson = (api: DockviewApi, json: unknown, isOffered: (id: string) => boolean): boolean => {
  const filtered = filterLayout(json, isOffered);
  if (!filtered) return false;
  try {
    api.fromJSON(filtered, { reuseExistingPanels: true });
  } catch {
    ensureSceneGroup(api);
    return false;
  }
  ensureSceneGroup(api);
  // fromJSON restores the titles it saved, which may be the long ones.
  holdTabTitles(api);
  return true;
};
