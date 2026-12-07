import { describe, expect, it } from "vitest";

import { filterLayout, SCENE_PANEL_ID } from "@/features/scene/dock/layoutFilter";
import { offeredPanelIds, panelById } from "@/features/scene/dock/panelRegistry";

/**
 * A public build handed a Layout saved where a private Connector is (#192): a browser's kept Layout
 * with that Connector's Panel open. The build has no definition for that Panel (no pack registered, as
 * in every test run that loads none), so the Layout loads without it and nothing throws.
 */

const PRIVATE_ID = "liaison-analysis";

const leaf = (id: string, views: string[], activeView = views[0]) => ({ type: "leaf", data: { id, views, activeView }, size: 300 });
const saved = {
  grid: {
    root: {
      type: "branch",
      data: [leaf("g-scene", [SCENE_PANEL_ID]), leaf("g-right", ["physics", PRIVATE_ID], PRIVATE_ID)],
      size: 800,
    },
    width: 1200,
    height: 800,
    orientation: "HORIZONTAL",
  },
  panels: Object.fromEntries(
    [SCENE_PANEL_ID, "physics", PRIVATE_ID].map((id) => [id, { id, contentComponent: id, title: id }]),
  ),
  activeGroup: "g-right",
};

describe("a public build and a saved Layout that names a private Connector's Panel", () => {
  it("has no definition for the Panel", () => {
    expect(panelById(PRIVATE_ID)).toBeUndefined();
  });

  it("loads the Layout without it, keeping the other Panel of its group in front", () => {
    const offered = offeredPanelIds(false);
    const result = filterLayout(saved, (id) => id === SCENE_PANEL_ID || offered.has(id));
    expect(Object.keys(result?.panels ?? {}).sort()).toEqual(["physics", SCENE_PANEL_ID]);
    const right = (result?.grid.root.data as { data: { views: string[]; activeView: string } }[])[1]!.data;
    expect(right).toMatchObject({ views: ["physics"], activeView: "physics" });
  });
});
