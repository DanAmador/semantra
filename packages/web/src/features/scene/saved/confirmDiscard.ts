import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

/**
 * Asks before a route replaces the Scene (#215). True when nothing is unsaved or the user agrees to
 * drop it; false on Cancel, and the route then leaves the Scene as it is.
 */
export const confirmDiscardUnsaved = (): boolean =>
  !useSceneSessionStore.getState().dirty ||
  window.confirm("You have unsaved changes in this Workspace. Discard them and continue?");
