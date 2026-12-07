import { useDatasetsDrawerStore, type DatasetsDrawerState } from "./datasetsDrawerStore";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/** Drops the wait of the link followed last, if it is still waiting. */
let stopWaiting: (() => void) | null = null;

const drawerMoved = (state: DatasetsDrawerState, previous: DatasetsDrawerState): boolean =>
  state.open !== previous.open || state.openedSourceId !== previous.openedSourceId;

/**
 * Opens the Datasets drawer on one Dataset (#177, for an old `/sources/:id` link): now, when it
 * is in the Scene, or as soon as the Scene attaches it. An old link boots the app with nothing
 * attached, and the Scene attaches its sources only after it mounts, so the link has to wait for
 * it. Opening or closing the drawer first drops the wait, and so does following another link, so
 * a late attach never opens the drawer on something the user has moved past. Presentation only:
 * it changes nothing in the Scene.
 */
export const openDatasetWhenInScene = (sourceId: string): void => {
  stopWaiting?.();
  const inScene = () => useSceneDataSourceStore.getState().attachedSources.has(sourceId);
  const open = () => useDatasetsDrawerStore.getState().openDataset(sourceId);
  if (inScene()) {
    open();
    return;
  }

  const stop = () => {
    stopScene();
    stopDrawer();
    if (stopWaiting === stop) stopWaiting = null;
  };
  const stopScene = useSceneDataSourceStore.subscribe(() => {
    if (!inScene()) return;
    stop();
    open();
  });
  const stopDrawer = useDatasetsDrawerStore.subscribe((state, previous) => {
    if (drawerMoved(state, previous)) stop();
  });
  stopWaiting = stop;
};
