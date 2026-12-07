import { describe, expect, it } from "vitest";

import { NODE_DOT_COLOR_GLSL, nodeDotColor, oklch } from "./nodeDotColor";

import {
  SCENE_DEFAULT_NODE_COLOR,
  SCENE_NODE_TYPE_PALETTE,
  SCENE_THEMES,
} from "@/features/scene/canvas/sceneTheme";

/**
 * Nodes that pop (#131). The owner found the paper look's dots muted: each
 * kind colour was capped to a quiet tint and mixed half with ink, so a
 * Wikidata hub read as dull olive, plum and slate dots. A dot now keeps its
 * hue with more chroma, held in a lightness band that reads on each canvas.
 */

const light = SCENE_THEMES.light.node.color;
const dark = SCENE_THEMES.dark.node.color;

const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** The paper look's recipe (#128), kept here to measure against: cap sRGB chroma at 0.2, then half ink. */
const paperLookDot = (hex: string) => {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255) as [number, number, number];
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const away = [r - luma, g - luma, b - luma];
  const amount = Math.hypot(...away);
  const capped = amount > 0.2 ? away.map((c) => luma + (c * 0.2) / amount) : [r, g, b];
  const ink = hexToRgb("#2a2923").map((c) => c / 255);
  const mixed = capped.map((c, i) => c + (ink[i]! - c) * 0.5);
  return `#${mixed.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}`;
};

/** Saturated colours the ontology generates per kind (seen live on the Graphify sample). */
const ONTOLOGY_COLOURS = ["#006821", "#c70048", "#fab97f", "#8a4b00"];

describe("nodeDotColor", () => {
  it.each([
    // kind hue, on paper, on the dark canvas
    ["#89a7cd", "#5987c0", "#77a8e5"], // ink blue
    ["#cdc699", "#92863b", "#d3c67b"], // wheat
    ["#c9949f", "#b8697c", "#dc889c"], // dusty rose
    ["#97b997", "#5f9460", "#87bf88"], // sage
    ["#b1a2ce", "#8f76b7", "#b59ce2"], // lavender
    ["#bdb6ae", "#8e8376", "#c0b5a8"], // stone
    ["#89916b", "#798445", "#a0ac6c"], // moss
    ["#a87d99", "#a66490", "#d18ab9"], // mauve
    ["#847f73", "#7a725e", "#aca490"], // untyped
  ])("draws %s as %s on paper and %s on ink", (hue, onPaper, onInk) => {
    expect(nodeDotColor(hue, light)).toBe(onPaper);
    expect(nodeDotColor(hue, dark)).toBe(onInk);
  });

  it("gives every palette hue at least twice the chroma the paper look did (stone, nearly grey, half again)", () => {
    for (const hex of SCENE_NODE_TYPE_PALETTE) {
      const before = oklch(paperLookDot(hex)).chroma;
      const factor = oklch(hex).chroma < 0.02 ? 1.5 : 2;
      expect(oklch(nodeDotColor(hex, light)).chroma).toBeGreaterThan(before * factor);
      expect(oklch(nodeDotColor(hex, dark)).chroma).toBeGreaterThan(before * factor);
    }
  });

  it("gives the ontology's saturated colours more chroma than before, but caps them", () => {
    for (const hex of ONTOLOGY_COLOURS) {
      const before = oklch(paperLookDot(hex)).chroma;
      for (const look of [light, dark]) {
        const after = oklch(nodeDotColor(hex, look)).chroma;
        expect(after).toBeGreaterThan(before * 2);
        expect(after).toBeLessThanOrEqual(look.maxChroma + 0.005);
      }
    }
  });

  it("keeps each palette hue's hue", () => {
    for (const hex of SCENE_NODE_TYPE_PALETTE) {
      const { chroma, hue } = oklch(hex);
      if (chroma < 0.02) continue; // stone is nearly grey; its hue is noise
      for (const look of [light, dark]) {
        const drawn = oklch(nodeDotColor(hex, look)).hue;
        const delta = Math.abs(((drawn - hue + 540) % 360) - 180);
        expect(delta).toBeLessThan(10);
      }
    }
  });

  it("every dot reads on its canvas (3:1, the non-text contrast rule)", () => {
    for (const hex of [...SCENE_NODE_TYPE_PALETTE, SCENE_DEFAULT_NODE_COLOR, ...ONTOLOGY_COLOURS]) {
      expect(contrast(nodeDotColor(hex, light), SCENE_THEMES.light.background)).toBeGreaterThanOrEqual(3);
      expect(contrast(nodeDotColor(hex, dark), SCENE_THEMES.dark.background)).toBeGreaterThanOrEqual(3);
    }
  });

  it("holds even a black or white kind colour inside the lightness band", () => {
    for (const look of [light, dark]) {
      for (const hex of ["#000000", "#ffffff"]) {
        const { lightness } = oklch(nodeDotColor(hex, { ...look, tintAmount: 0 }));
        expect(lightness).toBeGreaterThanOrEqual(look.minLightness - 0.005);
        expect(lightness).toBeLessThanOrEqual(look.maxLightness + 0.005);
      }
    }
  });

  it("ships a GLSL twin with the same steps, for the node shader", () => {
    expect(NODE_DOT_COLOR_GLSL).toContain("vec3 nodeDotColor(vec3 linearColor)");
    for (const uniform of [
      "uDotChromaBoost",
      "uDotMaxChroma",
      "uDotMinLightness",
      "uDotMaxLightness",
      "uDotTint",
      "uDotTintAmount",
    ]) {
      expect(NODE_DOT_COLOR_GLSL).toContain(uniform);
    }
  });
});
