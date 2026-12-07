import {
  DATASETS_PANE_ID,
  useDatasetsDrawerStore,
  type DrawerFace,
} from "./datasetsDrawerStore";
import { panelPaneId } from "./paneId";

import { findPanelElementById } from "@/features/scene/dock/panelDocuments";
import { drawerFacePanel, panelElementId } from "@/features/scene/dock/panelIds";

/**
 * Where a Datasets face is shown: the face's Panel, whose root and pane ids come from the Panel's id
 * (`panelElementId`, `panelPaneId`: the same helpers the faces give their elements with). A face
 * rendered with no pane id of its own keeps `DATASETS_PANE_ID`, so a pane lookup tries that too.
 * Each lookup searches every document a Panel can be in (a popped-out Panel's DOM is in its own
 * window's), so a way back to the Scene finds what it opened wherever the Layout put it.
 */

/** The faces to look in: the one named, else both, the one the drawer store shows first. */
const facesToSearch = (face?: DrawerFace): DrawerFace[] => {
  if (face) return [face];
  const shown = useDatasetsDrawerStore.getState().face;
  return [shown, shown === "scene" ? "library" : "scene"];
};

/** The element ids a face's root can have, in the order to look. */
export const faceRootIds = (face: DrawerFace): string[] => [panelElementId(drawerFacePanel(face))];

/** The element ids a face's pane can have, in the order to look. */
export const facePaneIds = (face: DrawerFace): string[] => [DATASETS_PANE_ID, panelPaneId(drawerFacePanel(face))];

const present = (ids: string[]): HTMLElement[] => {
  const found: HTMLElement[] = [];
  for (const id of ids) {
    const element = findPanelElementById(id);
    if (element && !found.includes(element)) found.push(element);
  }
  return found;
};

/** The roots on screen for a face (or, with none named, for either): each Panel's. */
export const findFaceRoots = (face?: DrawerFace): HTMLElement[] =>
  present(facesToSearch(face).flatMap((candidate) => faceRootIds(candidate)));

/** The panes on screen for a face (or, with none named, for either). */
export const findFacePanes = (face?: DrawerFace): HTMLElement[] =>
  present(facesToSearch(face).flatMap((candidate) => facePaneIds(candidate)));
