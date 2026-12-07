import { describe, expect, it } from "vitest";

import { filterLayout, SCENE_PANEL_ID } from "./layoutFilter";
import { offeredPanelIds } from "./panelRegistry";

const leaf = (id: string, views: string[], activeView = views[0]) => ({
  type: "leaf",
  data: { id, views, activeView, tabGroups: [{ id: "chip", panels: views }] },
  size: 300,
});
const branch = (...data: unknown[]) => ({ type: "branch", data, size: 800 });
const panelsOf = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { id, contentComponent: id, title: id }]));
const layout = (root: unknown, ids: string[], extra: Record<string, unknown> = {}) => ({
  grid: { root, width: 1200, height: 800, orientation: "HORIZONTAL", maximizedNode: { location: [1] } },
  panels: panelsOf(...ids),
  activeGroup: "g-right",
  ...extra,
});
const offered = (...ids: string[]) => (id: string) => ids.includes(id);

describe("filterLayout", () => {
  it("drops a Panel the build does not offer and keeps the rest", () => {
    const saved = layout(
      branch(leaf("g-scene", [SCENE_PANEL_ID]), leaf("g-right", ["node-details", "liaison-analysis"], "liaison-analysis")),
      [SCENE_PANEL_ID, "node-details", "liaison-analysis"],
    );
    const result = filterLayout(saved, offered("node-details"));
    expect(result).not.toBeNull();
    const right = (result?.grid.root.data as { data: { views: string[]; activeView: string } }[])[1].data;
    expect(right.views).toEqual(["node-details"]);
    expect(right.activeView).toBe("node-details");
    expect(Object.keys(result?.panels ?? {}).sort()).toEqual(["node-details", SCENE_PANEL_ID]);
    expect(result?.grid).not.toHaveProperty("maximizedNode");
    expect(right).not.toHaveProperty("tabGroups");
  });

  it("removes a group left empty and a branch left with no children", () => {
    const saved = layout(
      branch(leaf("g-scene", [SCENE_PANEL_ID]), branch(leaf("g-gone", ["gone-a"]), leaf("g-gone-2", ["gone-b"]))),
      [SCENE_PANEL_ID, "gone-a", "gone-b"],
    );
    const result = filterLayout(saved, offered());
    expect(result?.grid.root.data).toHaveLength(1);
    expect(result).not.toHaveProperty("activeGroup");
  });

  it("filters floating and edge groups, and drops every popout group", () => {
    const saved = layout(branch(leaf("g-scene", [SCENE_PANEL_ID])), [SCENE_PANEL_ID, "node-details", "gone", "physics"], {
      floatingGroups: [
        { data: { id: "f1", views: ["gone"] }, position: { top: 0, left: 0, width: 200, height: 200 } },
        { data: { id: "f2", views: ["node-details", "gone"] }, position: { top: 0, left: 0, width: 200, height: 200 } },
      ],
      popoutGroups: [{ data: { id: "p1", views: ["physics"] }, position: null }],
      edgeGroups: { right: { size: 360, visible: true, collapsed: true, group: { id: "thin-side", views: ["gone"] } } },
    });
    const result = filterLayout(saved, offered("node-details", "physics"));
    expect(result?.floatingGroups).toHaveLength(1);
    expect(result).not.toHaveProperty("popoutGroups");
    expect(result).not.toHaveProperty("edgeGroups");
    expect(Object.keys(result?.panels ?? {}).sort()).toEqual(["node-details", SCENE_PANEL_ID]);
  });

  // The Visual Style Panel went (scene-chrome R20); a Layout kept before still names it.
  it("loads a kept Layout that names the removed visual-style Panel, without it", () => {
    const saved = layout(
      branch(leaf("g-scene", [SCENE_PANEL_ID]), leaf("g-right", ["visual-style", "physics"], "visual-style")),
      [SCENE_PANEL_ID, "visual-style", "physics"],
      { floatingGroups: [{ data: { id: "f1", views: ["visual-style"] }, position: { top: 0, left: 0, width: 200, height: 200 } }] },
    );
    const result = filterLayout(saved, (id) => offeredPanelIds(false).has(id));
    expect(result).not.toBeNull();
    const right = (result?.grid.root.data as { data: { views: string[]; activeView: string } }[])[1].data;
    expect(right.views).toEqual(["physics"]);
    expect(right.activeView).toBe("physics");
    expect(result).not.toHaveProperty("floatingGroups");
    expect(Object.keys(result?.panels ?? {}).sort()).toEqual(["physics", SCENE_PANEL_ID]);
  });

  // The vault's Panels are deleted (R30); a Layout kept before still names them.
  it.each(["vault-properties", "vault-canvases"])("loads a kept Layout that names the removed %s Panel, without it", (removed) => {
    const saved = layout(
      branch(leaf("g-scene", [SCENE_PANEL_ID]), leaf("g-right", ["node-details", removed], removed)),
      [SCENE_PANEL_ID, "node-details", removed],
      { floatingGroups: [{ data: { id: "f1", views: [removed] }, position: { top: 0, left: 0, width: 200, height: 200 } }] },
    );
    for (const devMode of [false, true]) {
      const result = filterLayout(saved, (id) => offeredPanelIds(devMode).has(id));
      expect(result).not.toBeNull();
      const right = (result?.grid.root.data as { data: { views: string[]; activeView: string } }[])[1].data;
      expect(right.views).toEqual(["node-details"]);
      expect(right.activeView).toBe("node-details");
      expect(result).not.toHaveProperty("floatingGroups");
      expect(Object.keys(result?.panels ?? {}).sort()).toEqual(["node-details", SCENE_PANEL_ID]);
    }
  });

  // R28: Graph Changes and Seed come only with Developer tools; a Layout kept with them loads without (Scene Queries is everyone's, ticket 072).
  it("loads a kept Layout that names the dev-only Panels without them while Developer tools is off, with them once on", () => {
    const saved = layout(
      branch(leaf("g-scene", [SCENE_PANEL_ID]), leaf("g-right", ["node-details", "hierarchy-explorer", "graph-changes", "seed"])),
      [SCENE_PANEL_ID, "node-details", "hierarchy-explorer", "graph-changes", "seed"],
    );
    const viewsWhen = (devMode: boolean) =>
      (filterLayout(saved, (id) => offeredPanelIds(devMode).has(id))?.grid.root.data as { data: { views: string[] } }[])[1].data.views;
    expect(viewsWhen(false)).toEqual(["node-details", "hierarchy-explorer"]);
    expect(viewsWhen(true)).toEqual(["node-details", "hierarchy-explorer", "graph-changes", "seed"]);
  });

  it("keeps an edge group that holds no group, with its size and fold", () => {
    const saved = layout(branch(leaf("g-scene", [SCENE_PANEL_ID])), [SCENE_PANEL_ID], {
      edgeGroups: { right: { size: 360, visible: true, collapsed: true } },
    });
    expect(filterLayout(saved, offered())?.edgeGroups).toEqual({ right: { size: 360, visible: true, collapsed: true } });
  });

  it("keeps the rest of the Thin side group when one of its Panels is not offered", () => {
    const saved = layout(branch(leaf("g-scene", [SCENE_PANEL_ID])), [SCENE_PANEL_ID, "seed", "node-details"], {
      edgeGroups: {
        right: { size: 360, visible: true, collapsed: true, group: { id: "thin-side", views: ["seed", "node-details"], activeView: "seed" } },
      },
    });
    const right = filterLayout(saved, offered("node-details"))?.edgeGroups?.right;
    expect(right).toMatchObject({ size: 360, collapsed: true, group: { id: "thin-side", views: ["node-details"], activeView: "node-details" } });
  });

  it("refuses a layout without the Scene, and anything not shaped like a layout", () => {
    expect(filterLayout(layout(leaf("g", ["node-details"]), ["node-details"]), offered("node-details"))).toBeNull();
    expect(filterLayout(null, offered())).toBeNull();
    expect(filterLayout({ grid: 3, panels: {} }, offered())).toBeNull();
  });
});
