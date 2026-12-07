import { describe, expect, it } from "vitest";

import { panelForAnchor, TOUR_ANCHOR_PANEL } from "./tourAnchorPanels";

describe("panelForAnchor", () => {
  it("maps an anchor that lives in a Panel to that Panel", () => {
    expect(panelForAnchor("inspector-panel")).toBe("node-details");
    expect(panelForAnchor("datasets-panel")).toBe("datasets");
    expect(panelForAnchor("filmstrip")).toBe("timeline");
  });

  // Ticket 072: Scene Queries is everyone's Panel, so a beat on its anchor opens it as any Panel's does.
  it("maps the Scene Queries anchor to its Panel", () => {
    expect(panelForAnchor("scene-queries-panel")).toBe("hierarchy-explorer");
  });

  // Ticket 073: beat 8 points at the toolbar's command palette button and sends the visitor to Scene
  // Queries to switch the path back on, so the beat opens that Panel too.
  it("opens Scene Queries for the command palette's beat", () => {
    expect(panelForAnchor("command-palette")).toBe("hierarchy-explorer");
  });

  it("maps no other anchor: chrome and the Scene need no Panel", () => {
    expect(panelForAnchor("canvas")).toBeUndefined();
    expect(panelForAnchor("datasets")).toBeUndefined();
    expect(panelForAnchor(undefined)).toBeUndefined();
    expect(Object.keys(TOUR_ANCHOR_PANEL)).toHaveLength(5);
  });
});
