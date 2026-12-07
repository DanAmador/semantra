import type { SerializedDockview } from "dockview-react";

import { SCENE_PANEL_ID } from "./panelIds";

/** The Scene's dockview panel id and component name. Never a Panel, never offered (spec §3). */
export { SCENE_PANEL_ID };

type Json = Record<string, unknown>;
interface GroupState extends Json {
  id: string;
  views: string[];
  activeView?: string;
}
interface GridNode extends Json {
  type: "leaf" | "branch";
  data: unknown;
}
type Keep = (panelId: string) => boolean;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isGroupState = (value: unknown): value is GroupState =>
  isObject(value) &&
  typeof value.id === "string" &&
  Array.isArray(value.views) &&
  value.views.every((view) => typeof view === "string");

const isGridNode = (value: unknown): value is GridNode =>
  isObject(value) && (value.type === "leaf" || value.type === "branch");

/** A group's views without the dropped ones; null when none is left. Tab groups are dropped (we use none). */
const filterGroup = (group: unknown, keep: Keep): GroupState | null => {
  if (!isGroupState(group)) return null;
  const views = group.views.filter(keep);
  if (views.length === 0) return null;
  const { tabGroups: _tabGroups, ...rest } = group;
  const activeView = group.activeView !== undefined && views.includes(group.activeView) ? group.activeView : views[0];
  return { ...rest, views, activeView };
};

const filterNode = (node: unknown, keep: Keep): GridNode | null => {
  if (!isGridNode(node)) return null;
  if (node.type === "leaf") {
    const data = filterGroup(node.data, keep);
    return data ? { ...node, data } : null;
  }
  if (!Array.isArray(node.data)) return null;
  const children = node.data
    .map((child) => filterNode(child, keep))
    .filter((child): child is GridNode => child !== null);
  return children.length > 0 ? { ...node, data: children } : null;
};

const filterGridview = (grid: unknown, keep: Keep): Json | null => {
  if (!isObject(grid)) return null;
  const root = filterNode(grid.root, keep);
  if (!root) return null;
  const { maximizedNode: _maximizedNode, ...rest } = grid;
  return { ...rest, root };
};

/** Every group state under `value`: its id, and the views it holds. */
const collectGroups = (value: unknown, views: Set<string>, groupIds: Set<string>): void => {
  if (Array.isArray(value)) {
    for (const item of value) collectGroups(item, views, groupIds);
    return;
  }
  if (!isObject(value)) return;
  if (isGroupState(value)) {
    groupIds.add(value.id);
    for (const view of value.views) views.add(view);
    return;
  }
  for (const item of Object.values(value)) collectGroups(item, views, groupIds);
};

/**
 * A saved Layout with every Panel this build does not offer taken out, so `fromJSON` never meets a
 * component it lacks (spec §7). Popped-out windows are dropped (R11). Null when the Scene is not in
 * the grid or the input is not a layout: the caller then builds a preset.
 */
export const filterLayout = (layout: unknown, isOffered: Keep): SerializedDockview | null => {
  if (!isObject(layout) || !isObject(layout.panels)) return null;
  const keep: Keep = (id) => id === SCENE_PANEL_ID || isOffered(id);

  const grid = filterGridview(layout.grid, keep);
  if (!grid) return null;
  const gridViews = new Set<string>();
  collectGroups(grid, gridViews, new Set());
  if (!gridViews.has(SCENE_PANEL_ID)) return null;

  const floatingGroups = Array.isArray(layout.floatingGroups)
    ? layout.floatingGroups.flatMap((entry): Json[] => {
        if (!isObject(entry)) return [];
        if (entry.grid !== undefined) {
          const nested = filterGridview(entry.grid, keep);
          return nested ? [{ ...entry, grid: nested }] : [];
        }
        const data = filterGroup(entry.data, keep);
        return data ? [{ ...entry, data }] : [];
      })
    : [];

  const edgeGroups = isObject(layout.edgeGroups)
    ? Object.fromEntries(
        Object.entries(layout.edgeGroups).flatMap(([position, entry]) => {
          if (!isObject(entry)) return [];
          // An edge group that holds nothing keeps its size and fold; one whose Panels all went is dropped.
          if (entry.group === undefined) return [[position, entry]];
          const group = filterGroup(entry.group, keep);
          return group ? [[position, { ...entry, group }]] : [];
        }),
      )
    : {};

  const views = new Set<string>();
  const groupIds = new Set<string>();
  collectGroups([grid, floatingGroups, edgeGroups], views, groupIds);
  const panels = Object.fromEntries(Object.entries(layout.panels).filter(([id]) => views.has(id)));

  const {
    popoutGroups: _popoutGroups,
    floatingGroups: _floatingGroups,
    edgeGroups: _edgeGroups,
    activeGroup,
    ...rest
  } = layout;
  return {
    ...rest,
    grid,
    panels,
    ...(floatingGroups.length > 0 ? { floatingGroups } : {}),
    ...(Object.keys(edgeGroups).length > 0 ? { edgeGroups } : {}),
    ...(typeof activeGroup === "string" && groupIds.has(activeGroup) ? { activeGroup } : {}),
  } as unknown as SerializedDockview;
};
