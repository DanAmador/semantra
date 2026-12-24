// packages/obsidian-plugin/test/statusBarRoom.test.ts
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { coveredByStatusBar } from "../src/host/statusBarRoom";

/** The right sidebar's pane in a 1440 x 900 window, and boxes a status bar can have there. */
const pane = { left: 1140, top: 40, right: 1440, bottom: 900 };

describe("coveredByStatusBar", () => {
  it("is what the bar lies over at the pane's foot", () => {
    expect(coveredByStatusBar(pane, { left: 1060, top: 873.5, right: 1440, bottom: 900 })).toBe(27);
  });

  it("is nothing when the bar is beside the pane, under it, or hidden", () => {
    expect(coveredByStatusBar(pane, { left: 700, top: 874, right: 1140, bottom: 900 })).toBe(0);
    expect(coveredByStatusBar(pane, { left: 1060, top: 900, right: 1440, bottom: 926 })).toBe(0);
    expect(coveredByStatusBar(pane, { left: 0, top: 0, right: 0, bottom: 0 })).toBe(0);
  });
});
