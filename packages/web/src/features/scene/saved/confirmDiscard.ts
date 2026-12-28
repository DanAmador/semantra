import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { askToConfirm } from "@/shared/ui/askToConfirm";

/**
 * Asks before a route replaces the Scene (#215). True when nothing is unsaved or the user agrees to
 * drop it; false on Cancel, and the route then leaves the Scene as it is. `signal` takes the question
 * back when the route goes away first.
 */
export const confirmDiscardUnsaved = async (signal: AbortSignal): Promise<boolean> =>
  !useSceneSessionStore.getState().dirty ||
  askToConfirm({
    title: "Discard unsaved changes?",
    description: "This Workspace has changes that are not saved. Going on drops them.",
    yes: "Discard",
    no: "Keep them",
    destructive: true,
    signal,
  });
