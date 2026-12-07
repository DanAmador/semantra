import { afterEach, describe, expect, it } from "vitest";

import { DEV_ONLY_PANEL_IDS } from "./panelIds";
import { isPanelOffered, listPanels, offeredPanelIds, panelById, panelDefinitions, registerPanel, type PanelDefinition } from "./panelRegistry";

describe("panelRegistry", () => {
  it("lists the built-in Panels in the menu's order (R28)", () => {
    expect(listPanels().map((panel) => panel.id)).toEqual([
      "node-details",
      "timeline",
      "datasets",
      "connector-library",
      "physics",
      "hierarchy-explorer",
      "graph-changes",
      "seed",
    ]);
  });

  it("has no Visual Style Panel: its settings are in the Filters' row menus (scene-chrome R20)", () => {
    expect(listPanels().map((panel) => panel.id as string)).not.toContain("visual-style");
    expect(panelById("visual-style")).toBeUndefined();
    expect([...offeredPanelIds(true)]).not.toContain("visual-style");
  });

  // Ticket 072: Scene Queries is everyone's Panel, no longer behind Developer tools.
  it("offers everyone the Inspector, Timeline, Datasets, Connector library, Physics and Scene Queries, and no more (R28)", () => {
    expect([...offeredPanelIds(false)]).toEqual([
      "node-details",
      "timeline",
      "datasets",
      "connector-library",
      "physics",
      "hierarchy-explorer",
    ]);
  });

  it("Developer tools adds Graph Changes and Seed (R28)", () => {
    const added = [...offeredPanelIds(true)].filter((id) => !offeredPanelIds(false).has(id));
    expect(added).toEqual(["graph-changes", "seed"]);
    for (const id of added) {
      const panel = panelById(id);
      expect(panel && isPanelOffered(panel, false)).toBe(false);
      expect(panel && isPanelOffered(panel, true)).toBe(true);
    }
  });

  it("DEV_ONLY_PANEL_IDS is exactly the registry's devOnly set, the two Panels Developer tools adds", () => {
    expect(new Set(DEV_ONLY_PANEL_IDS)).toEqual(new Set(["seed", "graph-changes"]));
    expect(new Set(listPanels().filter((panel) => panel.devOnly).map((panel) => panel.id))).toEqual(new Set(DEV_ONLY_PANEL_IDS));
  });

  it("registers no vault Panel (R30): Properties and Canvases are deleted", () => {
    for (const id of ["vault-properties", "vault-canvases"]) {
      expect(panelById(id)).toBeUndefined();
      expect([...offeredPanelIds(true)]).not.toContain(id);
    }
  });

  it("keeps the name Scene Queries and describes it for people, not developers (ticket 072)", () => {
    const panel = panelById("hierarchy-explorer");
    expect(panel?.label).toBe("Scene Queries");
    expect(panel?.devOnly).toBeUndefined();
    expect(panel?.description).toBeTruthy();
    expect(panel?.description).not.toMatch(/registry|system|\bids?\b/i);
  });

  it("docks Scene Queries on the left and the Inspector on the right", () => {
    const side = (id: string) => listPanels().find((panel) => panel.id === id)?.side;
    expect(side("hierarchy-explorer")).toBe("left");
    expect(side("node-details")).toBe("right");
  });

  it("opens the Timeline below the Scene, offered outside dev mode (scene-ux R10)", () => {
    expect(panelById("timeline")).toMatchObject({ label: "Timeline", side: "below" });
    expect([...offeredPanelIds(false)]).toContain("timeline");
  });

  it("does not offer the ontology editor as a Panel", () => {
    expect(listPanels().map((panel) => panel.id)).not.toContain("ontology-creator");
  });
});

describe("registerPanel (spec R23)", () => {
  let undo: (() => void) | undefined;
  afterEach(() => {
    undo?.();
    undo = undefined;
  });

  // The id is a real registerable one (a private pack's); the definition is the test's own.
  const privatePanel = (label: string): PanelDefinition => ({
    id: "liaison-analysis",
    label,
    side: "right",
    Component: () => null,
  });

  it("lists a registered Panel after the built-in ones, and takes it back", () => {
    const panel = privatePanel("Test");
    undo = registerPanel(panel);
    expect(listPanels().at(-1)).toBe(panel);
    expect(panelById("liaison-analysis")).toBe(panel);
    expect(panelDefinitions.some((definition) => definition.id === "liaison-analysis")).toBe(false);
    undo();
    undo = undefined;
    expect(panelById("liaison-analysis")).toBeUndefined();
  });

  it("puts a second registration in the first one's place, once", () => {
    const first = registerPanel(privatePanel("First"));
    const second = privatePanel("Second");
    undo = registerPanel(second);
    expect(listPanels().filter((panel) => panel.id === "liaison-analysis")).toEqual([second]);
    first();
    expect(panelById("liaison-analysis")).toBeUndefined();
  });

  it("refuses a built-in Panel's id", () => {
    expect(() => registerPanel({ ...privatePanel("Test"), id: "node-details" })).toThrow(/built in/);
    expect(() => registerPanel({ ...privatePanel("Test"), id: "datasets" })).toThrow(/built in/);
  });
});
