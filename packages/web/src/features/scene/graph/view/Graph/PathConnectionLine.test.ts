// @vitest-environment jsdom
import { AdditiveBlending, Color, NormalBlending } from "three";
import { describe, expect, it } from "vitest";

import { PATH_CONNECTION_LOOK } from "./PathConnectionLine";

import {
  SCENE_HIGHLIGHT_COLOR,
  SCENE_SELECTION_COLOR,
} from "@/features/scene/canvas/sceneTheme";

const same = (actual: Color, hex: string) => {
  const expected = new Color(hex);
  expect(actual.r).toBeCloseTo(expected.r, 6);
  expect(actual.g).toBeCloseTo(expected.g, 6);
  expect(actual.b).toBeCloseTo(expected.b, 6);
};

describe("path rubber band on paper (#128)", () => {
  it("is ink while drawing and takes the signal when armed, at true colour (no bloom boost)", () => {
    same(PATH_CONNECTION_LOOK.tipDefault, SCENE_HIGHLIGHT_COLOR);
    same(PATH_CONNECTION_LOOK.tipArmed, SCENE_SELECTION_COLOR);
    same(PATH_CONNECTION_LOOK.lineArmed, SCENE_SELECTION_COLOR);
    for (const color of [PATH_CONNECTION_LOOK.tipDefault, PATH_CONNECTION_LOOK.tipArmed, PATH_CONNECTION_LOOK.lineArmed]) {
      expect(Math.max(color.r, color.g, color.b)).toBeLessThanOrEqual(1);
    }
  });

  it("runs an ink gradient, not the old indigo to violet", () => {
    for (const channel of [...PATH_CONNECTION_LOOK.gradientStart, ...PATH_CONNECTION_LOOK.gradientEnd]) {
      expect(channel).toBeLessThanOrEqual(0.1);
    }
  });

  it("blends normally: adding colour to paper only pushes it toward white", () => {
    expect(PATH_CONNECTION_LOOK.blending).toBe(NormalBlending);
    expect(PATH_CONNECTION_LOOK.blending).not.toBe(AdditiveBlending);
  });
});
