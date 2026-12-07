import { describe, expect, it } from "vitest";

import { viewCubeColors } from "./viewCubeColors";

import {
  SCENE_CHROME_BORDER_COLOR,
  SCENE_CHROME_MUTED_COLOR,
  SCENE_HOVER_TINT_COLOR,
  SCENE_PAPER_RAMP,
  SCENE_THEMES,
} from "@/features/scene/canvas/sceneTheme";

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe("view cube colours per theme (#131)", () => {
  it("on paper, keeps exactly the paper look's cube", () => {
    const light = viewCubeColors(SCENE_THEMES.light);
    expect(light.faces).toEqual({
      "-y": SCENE_PAPER_RAMP[950],
      "-z": SCENE_PAPER_RAMP[900],
      "-x": SCENE_PAPER_RAMP[800],
      "+z": SCENE_PAPER_RAMP[700],
      "+x": SCENE_PAPER_RAMP[600],
      "+y": SCENE_PAPER_RAMP[500],
    });
    expect(light.hover).toBe(SCENE_HOVER_TINT_COLOR);
    expect(light.edge).toBe(SCENE_CHROME_BORDER_COLOR);
    expect(light.backTo3D).toBe(SCENE_CHROME_MUTED_COLOR);
  });

  it("on the dark canvas, dark faces with a lighter silhouette and a light hover", () => {
    const dark = viewCubeColors(SCENE_THEMES.dark);
    const canvas = luminance(SCENE_THEMES.dark.background);
    for (const face of Object.values(dark.faces)) {
      expect(luminance(face)).toBeLessThan(0.2);
      expect(luminance(face)).toBeGreaterThanOrEqual(canvas);
      expect(luminance(dark.edge)).toBeGreaterThan(luminance(face));
    }
    expect(luminance(dark.hover)).toBeGreaterThan(luminance(dark.faces["+y"]));
  });
});
