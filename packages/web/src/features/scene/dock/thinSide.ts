import type { DockviewApi, DockviewGroupPanelApi, DockviewIDisposable } from "dockview-react";

import { THIN_EDGE, THIN_GROUP_ID } from "./panelIds";

import { getHost } from "@/shared/host/currentHost";

/** The least a Panel beside the Scene is given, and the Thin side group's width when it opens. */
export const MIN_SIDE_PX = 240;
export const THIN_OPEN_PX = 360;
/** The least the Scene keeps beside a Thin side group the person widened (scene-ux R19). */
export const MIN_SCENE_PX = 240;

/**
 * The Thin side group's open width in a layout this wide: at most half of it, so the Scene keeps the
 * larger share. Below a 480 px layout MIN_SIDE_PX wins and the Scene gets less than half.
 */
export const thinSideWidth = (layoutWidth: number): number =>
  layoutWidth > 0 ? Math.min(THIN_OPEN_PX, Math.max(MIN_SIDE_PX, Math.floor(layoutWidth * 0.5))) : THIN_OPEN_PX;

/** The widest a dragged Thin side group stays in a layout this wide: the Scene keeps MIN_SCENE_PX. */
export const thinSideCap = (layoutWidth: number): number => Math.max(MIN_SIDE_PX, layoutWidth - MIN_SCENE_PX);

/**
 * The layout width each api's Thin side group was last fitted at. A fit at that same width follows a
 * drag of the sash, so the width the person chose stands; a different width is a load or a resize.
 */
const fittedAt = new WeakMap<DockviewApi, number>();

/**
 * Fit the Thin side group to the layout. At a new layout width (a kept arrangement from another
 * window, the window resized, a first unfold) its open width goes back to `thinSideWidth` when it is
 * wider than half the layout (below a 480 px layout MIN_SIDE_PX wins and the Scene gets less than half). At the width it was last fitted at, the person dragged it: that width
 * stands while the Scene keeps MIN_SCENE_PX (scene-ux R19). A folded group is sized for when it
 * unfolds. No effect outside Thin.
 */
export const fitThinSide = (api: DockviewApi): void => {
  const group = api.getEdgeGroup(THIN_EDGE);
  if (!group || group.id !== THIN_GROUP_ID) return;
  // `api.width` is the grid's; the side group's slot is beside it.
  const layoutWidth = api.width + group.width;
  if (layoutWidth <= 0) return;
  const windowMoved = fittedAt.get(api) !== layoutWidth;
  fittedAt.set(api, layoutWidth);
  const open = group.isCollapsed() ? (api.toJSON().edgeGroups?.[THIN_EDGE]?.size ?? 0) : group.width;
  // A host pane squeezed narrow leaves dockview remembering less than a Panel needs: give it back once there is room for both.
  if (getHost().preferredLayout === "thin" && open < MIN_SIDE_PX && layoutWidth >= MIN_SIDE_PX + MIN_SCENE_PX) {
    group.setSize({ width: windowMoved ? thinSideWidth(layoutWidth) : MIN_SIDE_PX });
    return;
  }
  if (windowMoved) {
    const fitted = thinSideWidth(layoutWidth);
    if (open > Math.max(fitted, Math.floor(layoutWidth / 2))) group.setSize({ width: fitted });
    return;
  }
  const cap = thinSideCap(layoutWidth);
  if (open > cap) group.setSize({ width: cap });
};

/**
 * Keep the unfolded Thin side group within the layout as the window is resized, and as it is
 * unfolded from its strip. A resize fires no layout change; every layout pass of the group fires
 * its dimensions, so they are watched (watchDock follows the edge groups), and the fit runs after
 * that pass. A sash drag stands up to thinSideCap; a new layout width fits the group back to half.
 * `isLive` says whether the watch is still on, for a fit queued when it stopped.
 */
export const watchThinGroup = (api: DockviewApi, group: DockviewGroupPanelApi, isLive: () => boolean): DockviewIDisposable =>
  group.onDidDimensionsChange(() => {
    if (group.id !== THIN_GROUP_ID || group.isCollapsed()) return;
    queueMicrotask(() => {
      if (isLive()) fitThinSide(api);
    });
  });

/**
 * Says on an edge group's box in the layout whether the group is open. In a host's narrow pane the open
 * group covers the graph, and dockview sizes and places the box, not the group in it (plugin.css).
 */
export const markOpenSide = (api: DockviewApi, group: DockviewGroupPanelApi): void => {
  api.groups
    .find(({ id }) => id === group.id)
    ?.element.closest(".dv-view")
    ?.toggleAttribute("data-open-side", !group.isCollapsed());
};
