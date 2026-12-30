import { describe, expect, it } from "vitest";

import { SINK_LOOKS, sinkInk, sinkNameOnScene, sphereOutlineScale } from "./sinkLook";

import { oklch } from "@/features/scene/canvas/oklab";
import { SCENE_THEMES, type SceneThemeName } from "@/features/scene/canvas/sceneTheme";
import { contrastRatio, parseCssColor } from "@/shared/host/themeFromHost";
import { SEMANTIC_SINK_PALETTE } from "@/shared/lib/sinks";

const themes = Object.keys(SCENE_THEMES) as SceneThemeName[];
const contrast = (a: string, b: string) => contrastRatio(parseCssColor(a)!, parseCssColor(b)!);

describe("sinkInk", () => {
  it.each(themes)("gives every colour a rim that reads on the %s canvas, the viewer's own loud ones too", (name) => {
    for (const color of [...SEMANTIC_SINK_PALETTE, 0x8b5cf6, 0xffff00, 0x00ffff, 0xff00ff, 0x000000, 0xffffff]) {
      expect(contrast(sinkInk(color, name), SCENE_THEMES[name].background)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(themes)("holds colours in the %s canvas's calm band", (name) => {
    const { chroma } = oklch(sinkInk(0xff00ff, name));
    expect(chroma).toBeLessThanOrEqual(SINK_LOOKS[name].maxChroma + 0.01);
  });

  it("draws the palette on paper as the swatches show it", () => {
    for (const color of SEMANTIC_SINK_PALETTE) expect(parseInt(sinkInk(color, "light").slice(1), 16)).toBe(color);
  });
});

describe("sphereOutlineScale", () => {
  it("is the sphere's own size from far away, larger from near, and nothing from inside", () => {
    expect(sphereOutlineScale(100, 1e6)).toBeCloseTo(1, 5);
    expect(sphereOutlineScale(3, 5)).toBeCloseTo(1.25, 10);
    expect(sphereOutlineScale(100, 90)).toBeNull();
    expect(sphereOutlineScale(100, 100)).toBeNull();
  });
});

describe("sinkNameOnScene", () => {
  it("leaves a short name whole and cuts a long one at a word", () => {
    expect(sinkNameOnScene("Slow reading")).toBe("Slow reading");
    expect(sinkNameOnScene("The history of the railways of Portugal")).toBe("The history of the railways…");
    expect(sinkNameOnScene("Field recordings of the river", 17)).toBe("Field recordings…");
    expect(sinkNameOnScene("a".repeat(40))).toBe(`${"a".repeat(27)}…`);
  });
});
