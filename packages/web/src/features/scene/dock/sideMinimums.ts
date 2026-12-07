import type { DockviewApi } from "dockview-react";

import { useDockStore } from "./dockStore";
import { SCENE_PANEL_ID } from "./panelIds";
import { MIN_SCENE_PX, MIN_SIDE_PX } from "./thinSide";

/**
 * Give every docked group the least width it may be squeezed to: MIN_SIDE_PX for a Panel, MIN_SCENE_PX
 * for the Scene (scene-ux 088). dockview does not save a group's constraints and a group it makes
 * starts at 100 px, so this runs on every group that comes and every layout that loads; it sets
 * nothing a group already has. Floating and edge groups are left to their own sizing.
 */
export const holdSideMinimums = (api: DockviewApi): void => {
  for (const group of api.groups) {
    if (group.api.location.type !== "grid") continue;
    const least = group.panels.some((panel) => panel.id === SCENE_PANEL_ID) ? MIN_SCENE_PX : MIN_SIDE_PX;
    if (group.minimumWidth !== least) group.api.setConstraints({ minimumWidth: least });
  }
};

/**
 * A closed Panel's width goes to the Scene (ticket 131). dockview hands the room of a removed column to
 * the last column of the row, so closing Scene Queries grew the Inspector to half the window. The other
 * docked groups' widths are read as a Panel is removed (the group is still in the grid then) and put
 * back as its group goes; the Scene, being the rest of the row, takes the room. A group docked below the
 * Scene (the Timeline) shares the Scene's column, so its width is the Scene's and is left alone.
 * ponytail: "below" is the registry's side, so a Panel dragged under the Scene from a side still counts as a side column.
 * Subscribes to nothing: watchDock calls `onRemovePanel` and `onRemoveGroup`.
 */
export const holdClosedWidth = (api: DockviewApi): { onRemovePanel: () => void; onRemoveGroup: () => void } => {
  let before: Map<string, number> | null = null;
  const inSceneColumn = (group: DockviewApi["groups"][number]): boolean => {
    const { panels } = useDockStore.getState();
    return group.panels.some(
      (panel) => panel.id === SCENE_PANEL_ID || panels.find((definition) => definition.id === panel.id)?.side === "below",
    );
  };
  return {
    onRemovePanel: () => {
      before = new Map(
        api.groups
          .filter((group) => group.api.location.type === "grid" && !inSceneColumn(group))
          .map((group) => [group.id, group.width]),
      );
      // A snapshot is for the group removal that follows at once; one left over (a tab closed in a group that stays) is dropped.
      queueMicrotask(() => {
        before = null;
      });
    },
    onRemoveGroup: () => {
      const widths = before;
      before = null;
      if (!widths) return;
      for (const group of api.groups) {
        const width = widths.get(group.id);
        if (width !== undefined && group.width !== width) group.api.setSize({ width });
      }
    },
  };
};
