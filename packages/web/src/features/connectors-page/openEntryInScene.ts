import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { findFacePanes } from "@/features/datasets/drawer/datasetsPlaces";
import { whenSceneShows } from "@/features/workspace-pages/overview/sceneReturn";
import { inAppScope } from "@/shared/host/appScope";
import { requestAnimationFrame } from "@/shared/lib/timers";

/**
 * How long the pane holds focus against the Scene's own, in frames: about a second. A first boot
 * focuses the drawer as it opens and then, 50 ms after it mounts, the empty Scene's composer
 * (`SceneEmptyState`'s autofocus), both well inside it.
 */
const HOLD_FRAMES = 60;

/** The hold still running; a newer one replaces it. */
let current = 0;

/**
 * Puts focus in the pane once it is in reach, and keeps it there for about a second against what
 * the Scene does by itself as it boots (#201 review): the person asked for this pane, so a first
 * boot's autofocus does not take it. A key or a press is the person's own: it ends the hold, and
 * focus stays wherever they put it.
 */
const holdFocusOnPane = (): void => {
  const run = ++current;
  let personActed = false;
  const onPerson = inAppScope(() => {
    personActed = true;
  });
  window.addEventListener("keydown", onPerson, true);
  window.addEventListener("pointerdown", onPerson, true);
  const stop = () => {
    window.removeEventListener("keydown", onPerson, true);
    window.removeEventListener("pointerdown", onPerson, true);
  };
  let left = HOLD_FRAMES;
  const look = () => {
    if (run !== current || personActed || left === 0) {
      stop();
      return;
    }
    left -= 1;
    // The Library face's pane, wherever it is shown: beside the drawer or in its place, or the
    // Connector library Panel's, in the Panel's own document (a popped-out one is another's).
    const [pane] = findFacePanes("library");
    if (pane && pane.closest("[inert]") === null && !pane.contains(pane.ownerDocument.activeElement)) {
      pane.focus({ preventScroll: true });
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

/**
 * "Use it in the Scene" from a Connector's page (#201): once the Scene shows, the Datasets drawer
 * opens on its Library face with this entry picked, as a pick on its row does, and focus goes into
 * the drawer's pane, from a cold start too. Loaded only by the click that leaves the page for the
 * Scene: it reaches the Scene's stores, which the page itself must not load.
 */
export const openEntryInScene = (libraryEntryId: string): void =>
  whenSceneShows(() => {
    useDatasetsDrawerStore.getState().openEntry(libraryEntryId);
    holdFocusOnPane();
  });
