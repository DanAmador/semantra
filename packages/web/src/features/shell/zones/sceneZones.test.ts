import { describe, expect, it } from "vitest";

import { SCENE_CHROME_ZONES, SCENE_ZONE_IDS, chromeForZone } from "./sceneZones";

describe("scene layout zones (#83)", () => {
  it("assigns every piece of chrome to exactly one known zone", () => {
    const placed = SCENE_ZONE_IDS.flatMap((zone) => chromeForZone(zone));
    expect(placed.sort()).toEqual(Object.keys(SCENE_CHROME_ZONES).sort());
    for (const zone of Object.values(SCENE_CHROME_ZONES)) {
      expect(SCENE_ZONE_IDS).toContain(zone);
    }
  });

  it("keeps the brief's placements", () => {
    expect(SCENE_CHROME_ZONES["brand-card"]).toBe("top-left");
    expect(SCENE_CHROME_ZONES.toolbar).toBe("top-right");
    expect(SCENE_CHROME_ZONES["view-cube-slot"]).toBe("top-right");
    expect(SCENE_CHROME_ZONES.inspector).toBe("right-dock");
    expect(SCENE_CHROME_ZONES["gesture-hint"]).toBe("bottom-left");
    expect(SCENE_CHROME_ZONES["kind-legend"]).toBe("bottom-left");
    // Ticket 073: the query bar and its middle zone are gone.
    expect(Object.keys(SCENE_CHROME_ZONES)).not.toContain("command-bar");
    expect(SCENE_ZONE_IDS).not.toContain("bottom");
  });

  it("keeps the layout presets and pause in their own corner, under the jobs pill and the jobs popup above it", () => {
    expect(chromeForZone("bottom-right")).toEqual(["job-popup", "jobs", "simulation"]);
  });

  it("stacks the view cube under the toolbar, and the band holds the chips only (the Timeline is a Panel)", () => {
    expect(chromeForZone("top-right")).toEqual(["toolbar", "view-cube-slot"]);
    expect(chromeForZone("timeline")).toEqual(["path-banner", "walk-hint", "vault-shown", "run-feedback", "selection-chip"]);
  });
});
