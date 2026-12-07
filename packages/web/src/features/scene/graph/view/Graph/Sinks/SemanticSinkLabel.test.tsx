// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { sinkLabelTextColor } from "./SemanticSinkLabel";

import {
  SCENE_BACKGROUND_COLOR,
  SCENE_HIGHLIGHT_INK_COLOR,
  SCENE_LABEL_TEXT_COLOR,
} from "@/features/scene/canvas/sceneTheme";
import { DEFAULT_SEMANTIC_SINK_COLOR } from "@/shared/lib/sinks";

const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const rgbOf = (hex: number) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const luminance = (rgb: number[]) => 0.2126 * channel(rgb[0]!) + 0.7152 * channel(rgb[1]!) + 0.0722 * channel(rgb[2]!);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const fromCss = (hex: string) => rgbOf(parseInt(hex.slice(1), 16));
/** The pill as drawn: the sink colour at 0.82 over the paper. */
const pill = (background: number) => {
  const paper = fromCss(SCENE_BACKGROUND_COLOR);
  return rgbOf(background).map((c, i) => c * 0.82 + paper[i]! * 0.18);
};

describe("semantic sink label text on paper (#128)", () => {
  it("is ink on a light sink colour and paper on a dark one", () => {
    expect(sinkLabelTextColor(0xcdc699)).toBe(SCENE_LABEL_TEXT_COLOR);
    expect(sinkLabelTextColor(0xfffefa)).toBe(SCENE_LABEL_TEXT_COLOR);
    expect(sinkLabelTextColor(0x16150f)).toBe(SCENE_HIGHLIGHT_INK_COLOR);
    expect(sinkLabelTextColor(0x1d4ed8)).toBe(SCENE_HIGHLIGHT_INK_COLOR);
  });

  it("always takes the text colour that stands further off the pill", () => {
    const sweep = [DEFAULT_SEMANTIC_SINK_COLOR, 0xe0482a, 0x89a7cd, 0x97b997, 0x808080, 0x22c55e, 0xff00ff, 0x000000, 0xffffff];
    for (const background of sweep) {
      const chosen = fromCss(sinkLabelTextColor(background));
      const other = fromCss(
        sinkLabelTextColor(background) === SCENE_LABEL_TEXT_COLOR ? SCENE_HIGHLIGHT_INK_COLOR : SCENE_LABEL_TEXT_COLOR,
      );
      expect(contrast(chosen, pill(background))).toBeGreaterThanOrEqual(contrast(other, pill(background)));
      // The label is large, bold-weight 3D text; the better of ink and paper always clears 3:1.
      expect(contrast(chosen, pill(background))).toBeGreaterThanOrEqual(3);
    }
  });
});
