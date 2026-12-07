import type { MouseEvent } from "react";

import { SHAPE_PANE_TAB } from "@/features/datasets/drawer/DatasetPane";
import { DATASETS_BUTTON_ID, type DrawerFace } from "@/features/datasets/drawer/datasetsDrawerStore";
import { findFacePanes, findFaceRoots } from "@/features/datasets/drawer/datasetsPlaces";
import { openDatasetWhenInScene } from "@/features/datasets/drawer/openDatasetWhenInScene";
import { openLibraryInScene } from "@/features/datasets/drawer/openLibraryInScene";
import { useRecordsViewStore } from "@/features/datasets/records/recordsViewStore";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { findPanelElements } from "@/features/scene/dock/panelDocuments";
import { panelElementId } from "@/features/scene/dock/panelIds";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { focusOnceInReach, isPlainClick, isSceneShown, sceneShown, untilPageSettles } from "@/features/shell/workbench/focusInScene";
import { anchorSelector } from "@/features/tour/tourAnchors";

/**
 * What the Workspace overview's ways back to the Scene open there (#204). Each is the Scene's own
 * action, so the page and the Scene cannot drift: the Scene Queries Panel for Queries, the Timeline
 * Panel's row and button, and the Datasets drawer opened on one Dataset or on its Library face.
 * Presentation only; none of them changes what is in the Scene. The link that carries one also
 * goes to the Scene's route.
 *
 * The action runs once the Scene is showing again, not while it is parked behind the page: a
 * panel laid out, or a drawer asking for focus, inside a layer that is out of sight and inert
 * would do neither as it does from the Scene's own button.
 *
 * Focus follows the person: the link pressed is gone once the Scene shows, so each way back says
 * where focus goes. The panel it opened, for Queries and Timelines; the drawer, which takes focus
 * itself; and the toolbar's Workspace menu button for "Back to the Scene", where the page was opened
 * from.
 */

/** The Workspace menu's button in the toolbar: where a person came from, and where Back puts them. */
export const WORKSPACE_LINE = `#${DATASETS_BUTTON_ID}`;

/** Drops the action that is still waiting for the Scene, if one is. */
let stopWaiting: (() => void) | null = null;

/**
 * Runs `action` now when the Scene is shown, else once it is: the Scene session says it is open,
 * then the shell says its layer is in reach (`sceneShown`, published after the commit that lifts the
 * page's `inert`). Nothing is retried on a count. The last one asked wins.
 */
export const whenSceneShows = (action: () => void): void => {
  stopWaiting?.();
  let cancelled = false;
  let unsubscribe: (() => void) | null = null;
  stopWaiting = () => {
    cancelled = true;
    unsubscribe?.();
  };
  const run = () => {
    if (!cancelled) action();
  };
  const afterShell = () => {
    if (isSceneShown()) run();
    else void sceneShown().then(run);
  };
  if (useSceneSessionStore.getState().sceneVisible) {
    afterShell();
    return;
  }
  unsubscribe = useSceneSessionStore.subscribe((state) => {
    if (!state.sceneVisible) return;
    unsubscribe?.();
    afterShell();
  });
};

/**
 * A link to the Scene's route that opens something there. Only a plain click goes to the Scene in
 * this tab; one that opens the link elsewhere (a new tab, a download) leaves this tab's Scene as
 * it is.
 */
const onPlainClick =
  (action: () => void) =>
  (event: MouseEvent): void => {
    if (isPlainClick(event)) whenSceneShows(action);
  };

/**
 * The Scene Queries Panel, put on screen as the strip's toggle puts it, with focus in it (ticket 073:
 * the query bar that Queries opened before is gone). The Panel lays out a frame or more after the
 * open, in whichever document holds it, so focus looks for its root by the Panel's own id until it
 * is there (`focusOnceInReach`), and falls back to the Workspace menu button.
 */
export const showQueriesInScene = onPlainClick(() => {
  openPanel("hierarchy-explorer");
  focusOnceInReach(() => findPanelElements(`#${panelElementId("hierarchy-explorer")}`), WORKSPACE_LINE);
});

/**
 * The Timeline Panel, put on screen as the View menu's Panels row and the strip's Timeline button
 * put it, with focus in it. A Workspace with no Timeline shows the Panel's empty state.
 */
export const showTimelineInScene = onPlainClick(() => {
  openPanel("timeline");
  focusOnceInReach(() => findPanelElements(anchorSelector("filmstrip")), WORKSPACE_LINE);
});

/**
 * The drawer takes focus itself when it opens. One that was left open behind the page does not
 * open again, so focus is put on it here; a drawer that has just taken it keeps it. In the docked
 * shell the face is a Panel: its root and pane are found by the ids the faces give them
 * (`datasetsPlaces`), in whichever document the Panel is in.
 */
const drawer = (face: DrawerFace) => () => findFaceRoots(face);

/** The Datasets drawer, open on one Dataset, with focus in the drawer. */
export const showDatasetInScene = (sourceId: string) =>
  onPlainClick(() => {
    openDatasetWhenInScene(sourceId);
    focusOnceInReach(drawer("scene"), WORKSPACE_LINE);
  });

/** The drawer's pane, which the drawer gives focus to as it opens it on a Dataset. */
const pane = (face: DrawerFace) => () => findFacePanes(face);
/** The Mapping panel in the pane, under the Dataset's files and what it can do. */
const MAPPING_PANEL = '[data-mapping-panel="drawer"]';

/** Brings the Mapping panel into the pane's view as soon as the pane has drawn it. */
const revealMappingPanel = () => {
  const reveal = (): boolean => {
    const [panel] = findPanelElements(MAPPING_PANEL);
    if (!panel) return false;
    panel.scrollIntoView({ block: "nearest" });
    return true;
  };
  if (!reveal()) untilPageSettles(reveal);
};

/**
 * The Mapping panel of one Dataset (#205): the drawer open on it with its pane on Shape, where the
 * panel is and where a correction is made, and the panel in view. Focus goes to the pane, as the
 * drawer puts it there whenever it opens one; with the drawer left open behind the page, it is put
 * there here.
 */
export const showMappingInScene = (sourceId: string) =>
  onPlainClick(() => {
    useRecordsViewStore.getState().pickPaneTab(sourceId, SHAPE_PANE_TAB);
    openDatasetWhenInScene(sourceId);
    focusOnceInReach(pane("scene"), drawer("scene"));
    revealMappingPanel();
  });

/** The Datasets drawer, open on its Library face: everything that can be added. */
export const showLibraryInScene = onPlainClick(() => {
  openLibraryInScene();
  focusOnceInReach(drawer("library"), WORKSPACE_LINE);
});
