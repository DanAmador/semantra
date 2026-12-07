import { afterEach, describe, expect, it } from "vitest";

import {
  buildGroupNodeColors,
  getGroupNodeColors,
  NO_GROUP_NODE_COLORS,
  setGroupNodeColors,
} from "./groupNodeColors";

const membership = new Map<string, readonly string[]>([
  ["a", ["src", "src/ui"]],
  ["b", ["src"]],
  ["c", ["docs"]],
  ["d", ["misc", "misc/x"]],
]);

const colors = new Map([
  ["src", "#111111"],
  ["src/ui", "#222222"],
  ["docs", "#333333"],
]);

describe("buildGroupNodeColors", () => {
  it("passes each Group colour, published or picked, through themeHex", () => {
    const themeHex = (hex: string) => `shifted:${hex}`;
    const map = buildGroupNodeColors({
      membership,
      colors,
      groupColors: { docs: "#ABCDEF" },
      themeHex,
      paints: true,
    });
    expect(map.get("b")).toBe("shifted:#111111");
    expect(map.get("c")).toBe("shifted:#abcdef");
  });

  it("gives a node the colour of the deepest Group on its path that has one", () => {
    const map = buildGroupNodeColors({ membership, colors, groupColors: undefined, paints: true });
    expect(map.get("a")).toBe("#222222");
    expect(map.get("b")).toBe("#111111");
    expect(map.get("c")).toBe("#333333");
  });

  it("falls back to an outer Group's colour when the inner Group has none", () => {
    const map = buildGroupNodeColors({
      membership: new Map([["n", ["src", "src/lib"]]]),
      colors,
      groupColors: undefined,
      paints: true,
    });
    expect(map.get("n")).toBe("#111111");
  });

  it("leaves a node in no coloured Group out, so it keeps its kind colour", () => {
    const map = buildGroupNodeColors({ membership, colors, groupColors: undefined, paints: true });
    expect(map.has("d")).toBe(false);
    expect(map.has("nobody")).toBe(false);
  });

  it("lets the line's own colour win over the published one", () => {
    const map = buildGroupNodeColors({
      membership,
      colors,
      groupColors: { "src/ui": "#AA3366", misc: "#00ff00" },
      paints: true,
    });
    expect(map.get("a")).toBe("#aa3366");
    expect(map.get("b")).toBe("#111111");
    expect(map.get("d")).toBe("#00ff00");
  });

  it("does not paint with a quiet Group, so its nodes fall through to an outer coloured Group", () => {
    const map = buildGroupNodeColors({
      membership: new Map([
        ["n", ["src", "src/quiet"]],
        ["m", ["quiet"]],
      ]),
      colors: new Map([
        ["src", "#111111"],
        ["src/quiet", "#eeeeee"],
        ["quiet", "#eeeeee"],
      ]),
      groupColors: undefined,
      quiet: new Set(["src/quiet", "quiet"]),
      paints: true,
    });
    expect(map.get("n")).toBe("#111111");
    expect(map.has("m")).toBe(false);
  });

  it("paints with a quiet Group the line gave a colour", () => {
    const map = buildGroupNodeColors({
      membership: new Map([["m", ["quiet"]]]),
      colors: new Map([["quiet", "#eeeeee"]]),
      groupColors: { quiet: "#ABCDEF" },
      quiet: new Set(["quiet"]),
      paints: true,
    });
    expect(map.get("m")).toBe("#abcdef");
  });

  it("is empty when the line does not paint, or nothing is published", () => {
    expect(buildGroupNodeColors({ membership, colors, groupColors: undefined, paints: false })).toBe(NO_GROUP_NODE_COLORS);
    expect(buildGroupNodeColors({ membership, colors: null, groupColors: undefined, paints: true }).size).toBe(0);
  });
});

describe("the held map", () => {
  afterEach(() => setGroupNodeColors(NO_GROUP_NODE_COLORS));

  it("starts empty, and says whether a set changed it", () => {
    expect(getGroupNodeColors()).toBe(NO_GROUP_NODE_COLORS);
    expect(setGroupNodeColors(new Map([["a", "#111111"]]))).toBe(true);
    expect(getGroupNodeColors().get("a")).toBe("#111111");
    expect(setGroupNodeColors(new Map([["a", "#111111"]]))).toBe(false);
    expect(setGroupNodeColors(new Map([["a", "#222222"]]))).toBe(true);
    expect(setGroupNodeColors(NO_GROUP_NODE_COLORS)).toBe(true);
    expect(setGroupNodeColors(new Map())).toBe(false);
  });
});
