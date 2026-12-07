import { Color } from "three";
import { describe, expect, it } from "vitest";

import { TERRITORY_PALETTE, TERRITORY_PALETTES } from "./territoryColors";
import {
  TERRITORY_CONTOUR_ALPHA,
  TERRITORY_FAMILY_LINE_ALPHA,
  TERRITORY_FAMILY_LINE_WIDTH,
  TERRITORY_FILL_ALPHA,
  TERRITORY_INNER_LINE_ALPHA,
  TERRITORY_LINE_ALPHA,
  TERRITORY_LINE_HOVER_ALPHA,
  TERRITORY_THEME_LOOKS,
} from "./territoryLook";
import {
  DISPLAY_FRAGMENT_SHADER,
  createTerritoryThemeUniforms,
  territoryThemeUniforms,
} from "./territoryShaders";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { SCENE_BACKGROUND_COLOR, SCENE_THEMES } from "@/features/scene/canvas/sceneTheme";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb: number[]) => 0.2126 * channel(rgb[0]!) + 0.7152 * channel(rgb[1]!) + 0.0722 * channel(rgb[2]!);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe("territories on paper (#128)", () => {
  it("writes its colour in the output colour space, like the built-in materials", () => {
    const write = DISPLAY_FRAGMENT_SHADER.indexOf("gl_FragColor = vec4(outColor, outAlpha * uOpacity);");
    const convert = DISPLAY_FRAGMENT_SHADER.indexOf("#include <colorspace_fragment>");
    expect(write).toBeGreaterThan(-1);
    expect(convert).toBeGreaterThan(write);
  });

  it("draws boundaries and the coastline in ink, not a paler tone of the fill", () => {
    expect(DISPLAY_FRAGMENT_SHADER).toContain("vec3 lineColor = uLineColor;");
    expect(DISPLAY_FRAGMENT_SHADER).not.toContain("mix(color, PAPER, 0.3)");
    const lineColor = createTerritoryThemeUniforms("light").uLineColor.value;
    expect(lineColor.getHexString()).toBe("2a2923");
  });

  it("a resting fill still tints the paper for every palette hue", () => {
    const paper = hexToRgb(SCENE_BACKGROUND_COLOR);
    for (const hex of TERRITORY_PALETTE) {
      const fill = hexToRgb(hex).map((c, i) => c * TERRITORY_FILL_ALPHA + paper[i]! * (1 - TERRITORY_FILL_ALPHA));
      // A tinted region, not a wash: visible, but far from the ink of the nodes.
      expect(contrast(fill, paper)).toBeGreaterThanOrEqual(1.08);
      expect(contrast(fill, paper)).toBeLessThan(1.6);
    }
  });

  it("lines stay quieter than the nodes and firm up on hover", () => {
    expect(TERRITORY_CONTOUR_ALPHA).toBeLessThan(TERRITORY_LINE_ALPHA);
    expect(TERRITORY_LINE_ALPHA).toBeLessThanOrEqual(0.35);
    expect(TERRITORY_LINE_HOVER_ALPHA).toBeGreaterThan(TERRITORY_LINE_ALPHA);
  });
});

describe("nested Groupings (#124): hue families and their boundaries", () => {
  it("draws the boundary between two families heavier and wider than one inside a family", () => {
    expect(TERRITORY_FAMILY_LINE_ALPHA).toBeGreaterThan(TERRITORY_LINE_ALPHA);
    expect(TERRITORY_INNER_LINE_ALPHA).toBeLessThan(TERRITORY_LINE_ALPHA);
    expect(TERRITORY_FAMILY_LINE_WIDTH).toBeGreaterThan(1);
  });

  it("reads each region's family from the palette and switches the two weights on for nested Groupings only", () => {
    expect(DISPLAY_FRAGMENT_SHADER).toContain("float groupFamily(float group)");
    expect(DISPLAY_FRAGMENT_SHADER).toContain("uniform float uNested;");
    expect(DISPLAY_FRAGMENT_SHADER).toMatch(/uNested > 0\.5/);
  });

  it("can light a whole family, for a family name under the cursor", () => {
    expect(DISPLAY_FRAGMENT_SHADER).toContain("uniform float uHoverFamily;");
    expect(DISPLAY_FRAGMENT_SHADER).toMatch(/groupFamily\(group\) - uHoverFamily/);
  });
});

describe("a legend row pointing at the map (#129)", () => {
  it("lights every marked region, and reads a region's family past the mark", () => {
    expect(DISPLAY_FRAGMENT_SHADER).toContain("uniform float uHoverMarked;");
    expect(DISPLAY_FRAGMENT_SHADER).toMatch(/mod\(paletteAt\(group\)\.a, MARK\)/);
    expect(DISPLAY_FRAGMENT_SHADER).toMatch(/uHoverMarked > 0\.5 && isMarked\(group\)/);
  });
});

describe("territories in light and dark (#131)", () => {
  const lookOf = (name: "light" | "dark") => {
    const u = createTerritoryThemeUniforms(name);
    return {
      fill: u.uFillAlpha.value,
      line: u.uLineAlpha.value,
      contour: u.uContourAlpha.value,
      family: u.uFamilyLineAlpha.value,
      inner: u.uInnerLineAlpha.value,
      lineHex: `#${u.uLineColor.value.getHexString()}`,
      shift: u.uPaletteShift.value,
    };
  };

  it("light keeps the paper look's alphas and ink lines exactly, with no palette shift", () => {
    expect(lookOf("light")).toEqual({
      fill: TERRITORY_FILL_ALPHA,
      line: TERRITORY_LINE_ALPHA,
      contour: TERRITORY_CONTOUR_ALPHA,
      family: TERRITORY_FAMILY_LINE_ALPHA,
      inner: TERRITORY_INNER_LINE_ALPHA,
      lineHex: "#2a2923",
      shift: 0,
    });
  });

  it("dark lays the lifted palette on more thinly and draws light lines", () => {
    const dark = lookOf("dark");
    expect(dark.fill).toBeLessThan(TERRITORY_FILL_ALPHA);
    expect(dark.shift).toBe(1);
    expect(luminance(hexToRgb(dark.lineHex))).toBeGreaterThan(0.8);
    // Nested weights keep their order on dark.
    expect(dark.family).toBeGreaterThan(dark.line);
    expect(dark.inner).toBeLessThan(dark.line);
    expect(dark.contour).toBeLessThan(dark.line);
  });

  it("a resting dark fill reads as a calm region on ink: visible, never a wash", () => {
    const ink = hexToRgb(SCENE_THEMES.dark.background);
    const alpha = TERRITORY_THEME_LOOKS.dark.fillAlpha;
    for (const hex of TERRITORY_PALETTES.dark) {
      const fill = hexToRgb(hex).map((c, i) => c * alpha + ink[i]! * (1 - alpha));
      expect(contrast(fill, ink)).toBeGreaterThanOrEqual(1.25);
      expect(contrast(fill, ink)).toBeLessThan(2.2);
    }
  });

  it("every region's colour goes through the theme shift in the shader", () => {
    expect(DISPLAY_FRAGMENT_SHADER).toContain("return territoryThemeColor(paletteAt(group).rgb);");
    for (const uniform of ["uFillAlpha", "uLineAlpha", "uContourAlpha", "uFamilyLineAlpha", "uInnerLineAlpha", "uLineColor"]) {
      expect(DISPLAY_FRAGMENT_SHADER).toContain(`uniform ${uniform === "uLineColor" ? "vec3" : "float"} ${uniform};`);
    }
  });

  it("the display material's shared uniforms follow the theme store in place and ask for a frame", () => {
    useThemeStore.getState().setPreference("light");
    const shared = territoryThemeUniforms();
    expect(territoryThemeUniforms()).toBe(shared);
    expect(shared.uPaletteShift.value).toBe(0);
    const frames = renderQueue.getState().frameRequestCounter;

    useThemeStore.getState().setPreference("dark");
    expect(shared.uPaletteShift.value).toBe(1);
    expect(shared.uFillAlpha.value).toBe(TERRITORY_THEME_LOOKS.dark.fillAlpha);
    expect(shared.uLineColor.value.equals(new Color(TERRITORY_THEME_LOOKS.dark.lineColor))).toBe(true);
    expect(renderQueue.getState().frameRequestCounter).toBeGreaterThan(frames);

    useThemeStore.getState().setPreference("light");
    expect(shared.uFillAlpha.value).toBe(TERRITORY_FILL_ALPHA);
    useThemeStore.getState().setPreference("system");
  });
});
