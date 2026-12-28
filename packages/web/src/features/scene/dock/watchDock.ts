import type { DockviewApi } from "dockview-react";

import { flushSave, followEdgeGroups, scheduleSave, useDockStore } from "./dockStore";
import { holdClosedWidth, holdSideMinimums } from "./sideMinimums";
import { holdTabTitles } from "./tabTitles";
import { markOpenSide, watchThinGroup } from "./thinSide";
import type { PanelId } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";

/**
 * The one watcher of a mounted dock: the one subscription to Layout changes, and the fixes that
 * follow one, in a fixed order: follow the edge groups, mirror the store, hold the side minimums,
 * hold the tab titles, then save. Also the events that fire no Layout change (a Panel added or
 * removed, a group added or removed, a fold). It syncs once on subscribing, so the store sees the
 * built Layout and the flushed opens. Returns how to stop: a save still waiting is made, and the
 * store forgets the api.
 */
export const watchDock = (api: DockviewApi): (() => void) => {
  let live = true;
  const sync = () => useDockStore.getState().syncFromApi();
  const closedWidth = holdClosedWidth(api);
  const edges = followEdgeGroups(api, (group) => {
    const stopThin = watchThinGroup(api, group, () => live);
    // A Thin side group folding fires no Layout change: the store and the save hear it here.
    markOpenSide(api, group);
    const stopFold = group.onDidCollapsedChange(() => {
      markOpenSide(api, group);
      sync();
      scheduleSave();
    });
    return {
      dispose: () => {
        stopThin.dispose();
        stopFold.dispose();
      },
    };
  });
  const subscriptions = [
    api.onDidAddPanel(() => {
      sync();
      holdTabTitles(api);
    }),
    api.onDidRemovePanel(() => {
      sync();
      closedWidth.onRemovePanel();
    }),
    api.onDidActivePanelChange(sync),
    api.onDidAddGroup(() => {
      edges.follow();
      holdSideMinimums(api);
    }),
    api.onDidRemoveGroup(() => {
      edges.follow();
      closedWidth.onRemoveGroup();
    }),
    api.onDidLayoutChange(() => {
      edges.follow();
      sync();
      holdSideMinimums(api);
      holdTabTitles(api);
      scheduleSave();
    }),
  ];
  edges.follow();
  holdSideMinimums(api);
  holdTabTitles(api);
  sync();
  return () => {
    live = false;
    flushSave();
    for (const subscription of subscriptions) subscription.dispose();
    edges.stop();
    useDockStore.getState().setApi(null);
  };
};

/**
 * Boot a mounted layout (pre-flight P2): register, build, flush the opens that waited, then watch.
 * The one place the dock is wired; returns how to stop watching.
 */
export const bootDock = (
  api: DockviewApi,
  panels: readonly PanelDefinition[],
  buildLayout: (api: DockviewApi) => void,
  openPending: (id: PanelId) => void,
): (() => void) => {
  useDockStore.getState().setApi(api, panels);
  try {
    buildLayout(api);
  } catch (error) {
    // A build that throws must not leave the store without its watchers or the queued opens unflushed.
    console.error("The Layout could not be built:", error);
  }
  for (const id of useDockStore.getState().takePending()) openPending(id);
  return watchDock(api);
};
