import type { AddPanelOptions, DockviewApi, SerializedDockview } from "dockview-react";
import { toast } from "sonner";

import { useDockStore } from "./dockStore";
import { useLayoutStore } from "./layoutStore";
import { clearPanels, ensureSceneGroup, loadLayoutJson } from "./loadLayout";
import { INSPECTOR_PANEL_ID, SCENE_PANEL_ID, THIN_EDGE, THIN_GROUP_ID } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";
import { fitThinSide, MIN_SIDE_PX, thinSideWidth } from "./thinSide";

import { useDevModeStore } from "@/shared/config/devMode";
import { getHost } from "@/shared/host/currentHost";
import { assertNever } from "@/shared/lib/assertNever";

export { THIN_EDGE, THIN_GROUP_ID };

export type LayoutName = "explore" | "query" | "inspect" | "thin";
export const LAYOUT_NAMES: readonly LayoutName[] = ["explore", "query", "inspect", "thin"];
export const LAYOUT_LABELS: Record<LayoutName, string> = {
  explore: "Explore",
  query: "Query",
  inspect: "Inspect",
  thin: "Thin",
};

/** Narrower than this, a browser that chose no Layout opens Thin (R9). */
export const THIN_BELOW_PX = 960;

/** The Panels beside the Scene take at most this share of the width, so the Scene keeps the larger share (scene-ux R20); no Panel is shrunk under MIN_SIDE_PX. */
const SIDE_SHARE = 0.45;

/** Scene Queries' width beside the Scene, as a Layout ships it (ticket 072). */
const SCENE_QUERIES_WIDTH = 340;

/**
 * A stored name this build does not know (an older or newer build wrote it) is none chosen. A host
 * that asks for a Layout gets it whatever was chosen before (plugin spec §3).
 */
export const startingLayout = (input: {
  active: LayoutName | null;
  width: number;
  staticMode: boolean;
  /** The Layout the host's pane asks for: Obsidian asks for Thin, and gets it every time (plugin spec §3). */
  hostLayout?: LayoutName;
}): LayoutName =>
  input.hostLayout ??
  (!input.staticMode && input.active && LAYOUT_NAMES.includes(input.active)
    ? input.active
    : input.width < THIN_BELOW_PX
      ? "thin"
      : "explore");

type Position = AddPanelOptions["position"];

/**
 * The widths a Layout asks for, shrunk together when they would take more than SIDE_SHARE of the
 * layout: a 1024 px window leaves the Scene the larger share (Query: 240 and 246 px, the Scene 538).
 */
const fitWidths = (api: DockviewApi, wanted: readonly number[]): number[] => {
  const total = wanted.reduce((sum, width) => sum + width, 0);
  const budget = api.width * SIDE_SHARE;
  if (api.width <= 0 || total <= budget) return [...wanted];
  return wanted.map((width) => Math.max(MIN_SIDE_PX, Math.floor((width * budget) / total)));
};

/** The side icons a new Obsidian pane starts with (ui-audit/363): Inspector and Queries only; the rest join when opened. */
const OBSIDIAN_THIN_PANELS: ReadonlySet<string> = new Set([INSPECTOR_PANEL_ID, "hierarchy-explorer"]);

/** How each Layout ships (spec §7). A Panel that is not offered is skipped. Never touches the Scene panel. */
export const buildPreset = (
  api: DockviewApi,
  name: LayoutName,
  panels: readonly PanelDefinition[],
  offered: ReadonlySet<string>,
): void => {
  clearPanels(api);
  /** `behind`: a tab that does not come to the front of its group. */
  const place = (id: string, position: Position, initialWidth?: number, behind = false): boolean => {
    const panel = panels.find((candidate) => candidate.id === id);
    if (!panel || !offered.has(id)) return false;
    api.addPanel({
      id,
      component: id,
      title: panel.label,
      renderer: "onlyWhenVisible",
      position,
      ...(initialWidth ? { initialWidth } : {}),
      ...(behind ? { inactive: true } : {}),
    });
    return true;
  };
  const besideScene = (direction: "left" | "right"): Position => ({ referencePanel: SCENE_PANEL_ID, direction });
  // `fitWidths` over the Panels this Layout will place: one it skips (not offered) takes no share (F12).
  const widthsFor = (wanted: Readonly<Record<string, number>>): Map<string, number> => {
    const ids = Object.keys(wanted).filter((id) => offered.has(id) && panels.some((panel) => panel.id === id));
    const widths = fitWidths(api, ids.map((id) => wanted[id] ?? 0));
    return new Map(ids.map((id, index) => [id, widths[index] ?? 0]));
  };

  // Explore ships as the Scene alone (ticket 131): Scene Queries opens from View, the Inspector on right-click Explore.
  // Query, Inspect and Thin are arrangements a person asks for, and still ship with their Panels.
  switch (name) {
    case "explore":
      return;
    case "query": {
      const widths = widthsFor({ "hierarchy-explorer": SCENE_QUERIES_WIDTH, datasets: 392 });
      place("hierarchy-explorer", besideScene("left"), widths.get("hierarchy-explorer"));
      place("datasets", besideScene("right"), widths.get("datasets"));
      return;
    }
    case "inspect": {
      // The Inspector right with Datasets left, Scene Queries a tab behind Datasets; Graph Changes joins
      // under the Inspector with Developer tools (R31).
      const widths = widthsFor({ "node-details": 368, datasets: 392 });
      const inspector = place("node-details", besideScene("right"), widths.get("node-details"));
      const datasets = place("datasets", besideScene("left"), widths.get("datasets"));
      if (datasets) place("hierarchy-explorer", { referencePanel: "datasets", direction: "within" }, undefined, true);
      else place("hierarchy-explorer", besideScene("left"), fitWidths(api, [SCENE_QUERIES_WIDTH])[0]);
      if (inspector) place("graph-changes", { referencePanel: "node-details", direction: "below" });
      else place("graph-changes", besideScene("right"), fitWidths(api, [368])[0]);
      return;
    }
    case "thin": {
      // In Obsidian a new pane starts with Inspector and Queries only (ui-audit/363); the web app keeps
      // every offered Panel except the Timeline, which joins on demand (openDocked).
      const inObsidian = getHost().preferredLayout === "thin";
      const thin = panels.filter(
        (panel) =>
          offered.has(panel.id) &&
          (inObsidian ? OBSIDIAN_THIN_PANELS.has(panel.id) : panel.id !== "timeline"),
      );
      if (thin.length === 0) return;
      api.addEdgeGroup(THIN_EDGE, { id: THIN_GROUP_ID, initialSize: thinSideWidth(api.width), collapsed: true });
      thin.forEach((panel, index) =>
        api.addPanel({
          id: panel.id,
          component: panel.id,
          title: panel.label,
          renderer: "onlyWhenVisible",
          position: { referenceGroup: THIN_GROUP_ID },
          inactive: index > 0,
        }),
      );
      return;
    }
    default:
      assertNever(name);
  }
};

/** What this build offers right now: a Layout ships with exactly this, and a kept arrangement loads through it. */
const offeredNow = (panels: readonly PanelDefinition[]): Set<string> => {
  const devMode = useDevModeStore.getState().devMode;
  return new Set(panels.filter((panel) => !panel.devOnly || devMode).map((panel) => panel.id));
};

interface GridNode {
  type: string;
  data: { id?: string; views?: string[] } | GridNode[];
}

const leavesOf = (node: GridNode): { id?: string; views?: string[] }[] =>
  node.type === "leaf" ? [node.data as { id?: string; views?: string[] }] : (node.data as GridNode[]).flatMap(leavesOf);

/**
 * The groups left of the Scene in the docked grid, nearest last: the siblings before the Scene's
 * branch in every row (a horizontal branch) on the way down to it. `null` when the Scene is not found.
 */
const groupsLeftOfScene = (node: GridNode, horizontal: boolean): { id?: string; views?: string[] }[] | null => {
  if (node.type === "leaf") return (node.data as { views?: string[] }).views?.includes(SCENE_PANEL_ID) ? [] : null;
  const children = node.data as GridNode[];
  for (const [index, child] of children.entries()) {
    const found = groupsLeftOfScene(child, !horizontal);
    if (found) return horizontal ? [...children.slice(0, index).flatMap(leavesOf), ...found] : found;
  }
  return null;
};

/** The group a Panel joins as a tab when the Scene already has a column on its left: Datasets', else the nearest. */
const leftGroupId = (api: DockviewApi): string | undefined => {
  const { grid } = api.toJSON();
  const left = groupsLeftOfScene(grid.root, String(grid.orientation) === "HORIZONTAL") ?? [];
  return (left.find((leaf) => leaf.views?.includes("datasets")) ?? left.at(-1))?.id;
};

/**
 * The one-time migration's second half (ticket 072): a Layout kept before Scene Queries opened by
 * default gets it on the left, once (`sceneQueriesDue`, `layoutStore.ts`). It joins the left column as
 * a tab in front (Datasets' group when there is one), so the Scene keeps its width, and is its own
 * column only when nothing is left of the Scene. True when it was added.
 */
const addSceneQueriesLeft = (api: DockviewApi, panels: readonly PanelDefinition[], offered: ReadonlySet<string>): boolean => {
  const panel = panels.find((candidate) => candidate.id === "hierarchy-explorer");
  if (!panel || !offered.has(panel.id) || api.getPanel(panel.id)) return false;
  const group = leftGroupId(api);
  api.addPanel({
    id: panel.id,
    component: panel.id,
    title: panel.label,
    renderer: "onlyWhenVisible",
    ...(group
      ? { position: { referenceGroup: group } }
      : {
          position: { referencePanel: SCENE_PANEL_ID, direction: "left" as const },
          initialWidth: fitWidths(api, [SCENE_QUERIES_WIDTH])[0],
        }),
  });
  return true;
};

/** The kept arrangement of `name` if it loads, else how it ships. */
export const applyNamedLayout = (api: DockviewApi, name: LayoutName): void => {
  const { panels } = useDockStore.getState();
  const offered = offeredNow(panels);
  const store = useLayoutStore.getState();
  const kept = store.kept[name];
  const sceneQueriesDue = store.sceneQueriesDue.includes(name);
  if (kept) {
    // Panels and edge groups of the Layout leaving go first, so none lingers beside the kept one.
    clearPanels(api);
    if (loadLayoutJson(api, kept, (id) => offered.has(id))) {
      // Kept in a wider window, the Thin side group could take most of this one.
      fitThinSide(api);
      if (sceneQueriesDue) {
        // Kept now, not by autosave: at start the Layout is built before autosave watches it, and no
        // later change need come, so the added Panel would be lost on the next load (fix round 2).
        // The mark goes only once the Layout holding Scene Queries is kept.
        if (addSceneQueriesLeft(api, panels, offered)) useLayoutStore.getState().keep(name, api.toJSON());
        useLayoutStore.getState().takeSceneQueriesDue(name);
      }
      return;
    }
    // A kept arrangement that cannot load is thrown away, so it is not tried again on every start.
    console.warn(`The kept "${name}" Layout could not be loaded and was removed; it opens as it ships.`);
    useLayoutStore.getState().reset(name);
  }
  buildPreset(api, name, panels, offered);
  ensureSceneGroup(api);
  // The preset places Scene Queries itself, and a Layout with nothing kept builds it again next time.
  if (sceneQueriesDue) useLayoutStore.getState().takeSceneQueriesDue(name);
};

/** The View menu's Layout radio. The name is chosen before it is built, so autosave never writes it into the old one. */
export const chooseLayout = (name: LayoutName): void => {
  const { api } = useDockStore.getState();
  const { current, keep, choose } = useLayoutStore.getState();
  // Autosave is debounced: write the arrangement now, or a move made a moment ago is lost with the switch.
  if (api && current) keep(current, api.toJSON());
  choose(name);
  if (api) applyNamedLayout(api, name);
};

/** "Reset this layout": the Layout on screen goes back to how it ships, and a toast offers Undo. */
export const resetActiveLayout = (): void => {
  const { current, kept, sceneQueriesDue, reset } = useLayoutStore.getState();
  const name = current ?? "explore";
  const { api, panels } = useDockStore.getState();
  // What Undo brings back: the arrangement on screen, and what was kept for the Layout.
  const before: SerializedDockview | null = api ? api.toJSON() : null;
  const keptBefore = kept[name];
  const dueBefore = sceneQueriesDue.includes(name);
  reset(name);
  if (!api) return;
  try {
    buildPreset(api, name, panels, offeredNow(panels));
  } catch (error) {
    console.error("Reset could not build the Layout; putting it back:", error);
    ensureSceneGroup(api);
    if (before && !loadLayoutJson(api, before, (id) => offeredNow(panels).has(id))) {
      try {
        buildPreset(api, "explore", panels, offeredNow(panels));
      } catch {
        // The Scene alone is still a working layout.
      }
    }
    restoreKept(name, keptBefore, dueBefore);
    toast.error("Reset failed; the Layout is as it was.");
    return;
  }
  ensureSceneGroup(api);
  toast("Layout reset.", {
    action: {
      label: "Undo",
      onClick: () => {
        const { api: live } = useDockStore.getState();
        if (!live || !before) return;
        clearPanels(live);
        if (!loadLayoutJson(live, before, (id) => offeredNow(panels).has(id))) {
          // The old arrangement would not load again: keep the reset one rather than empty Panels.
          buildPreset(live, name, panels, offeredNow(panels));
          ensureSceneGroup(live);
          return;
        }
        fitThinSide(live);
        restoreKept(name, keptBefore, dueBefore);
      },
    },
  });
};

const restoreKept = (name: LayoutName, kept: SerializedDockview | undefined, due: boolean): void => {
  const store = useLayoutStore.getState();
  if (kept) store.keep(name, kept);
  if (due) useLayoutStore.setState((state) => ({ sceneQueriesDue: [...new Set([...state.sceneQueriesDue, name])] }));
};
