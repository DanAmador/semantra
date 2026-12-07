import { useGraphStore } from "@/entities/brain/store";
import { createPathFromSelection } from "@/features/interaction/lib/pathFromSelection";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";

export type FindPathsAction = "open-palette" | "interactive-draw" | "path-query";

/** What "Find paths" does for a selection of this size. */
export const resolveFindPathsAction = (
  selectionCount: number,
  _devMode = false,
): FindPathsAction => {
  if (selectionCount >= 2) return "path-query";
  return "interactive-draw";
};

/**
 * Not on the toolbar since the scene-chrome rework (owner: somewhat broken); the P key and the node
 * menu's Find path from here still run their own path code (`runPathFromSelection`).
 *
 * The toolbar's Find paths button (#239), hidden:
 * - several nodes: a path Query through the selection's parts (P does the same);
 * - nothing or one node selected: starts the interactive path gesture.
 *
 * Kept with no caller on purpose (scene-chrome spec R7), so knip is told to leave it.
 * @lintignore
 */
export const runFindPaths = (): void => {
  const selectedNodeIds = getSelectedNodeIds();
  const { brain } = useGraphStore.getState();
  const action = resolveFindPathsAction(selectedNodeIds.size);

  if (action === "interactive-draw") {
    const startId = selectedNodeIds.size === 1 ? selectedNodeIds.values().next().value : null;
    useInteractivePathStore.getState().activate(startId);
    return;
  }

  createPathFromSelection(brain);
};
