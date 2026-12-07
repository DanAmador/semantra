// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import postcss from "postcss";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import tailwindcss from "tailwindcss";
import resolveConfig from "tailwindcss/resolveConfig";
import { describe, expect, it } from "vitest";

import * as sceneTheme from "./sceneTheme";

import { DEFAULT_EDGE_STYLES } from "@/features/scene/graph/view/Graph/Edges/edgeConstants";
import { TERRITORY_PALETTE } from "@/features/scene/graph/view/Graph/Territories/territoryColors";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";
import { Select } from "@/shared/ui/primitives/select";
import { Textarea } from "@/shared/ui/primitives/textarea";

/**
 * The app looks like the grouping prototype (#128): a paper canvas, ink text and
 * ONE signal colour, in light and dark (#131). These tests pin the theme files,
 * not component class names: the Tailwind remaps, the CSS variables and the
 * scene constants.
 */

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "../../../..");
const requireFromHere = createRequire(import.meta.url);

const TAILWIND_CONFIG_PATH = resolve(webRoot, "tailwind.config.cjs");
const INDEX_CSS_PATH = resolve(webRoot, "src/index.css");
const SCENE_THEME_PATH = resolve(here, "sceneTheme.ts");

type Palette = Record<string, Record<string, string> | string>;
type ThemeName = "light" | "dark";

const tailwindConfig = requireFromHere(TAILWIND_CONFIG_PATH);
/** Both themes' colour tables, by role (fills and borders; text and caret). */
const PALETTES = tailwindConfig.semantraThemes as Record<ThemeName, { surface: Palette; text: Palette; shadowInk: string }>;
const theme = resolveConfig(tailwindConfig).theme as unknown as {
  colors: Palette;
  textColor: Palette;
  caretColor: Palette;
};
const indexCss = readFileSync(INDEX_CSS_PATH, "utf8");
const THEMES: ThemeName[] = ["light", "dark"];

// ---------------------------------------------------------------- colour maths

type Rgb = readonly [number, number, number];

const hexToRgb = (hex: string): Rgb => {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? [...clean].map((c) => c + c).join("") : clean.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as unknown as Rgb;
};

const hslToRgb = (h: number, s: number, l: number): Rgb => {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
};

const channelToLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: Rgb) =>
  0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);

const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** Hue in degrees and HSL saturation, 0 to 1. */
const hueAndSaturation = ([r, g, b]: Rgb) => {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0, lightness: l };
  const saturation = d / (1 - Math.abs(2 * l - 1));
  let hue: number;
  if (max === rn) hue = ((gn - bn) / d) % 6;
  else if (max === gn) hue = (bn - rn) / d + 2;
  else hue = (rn - gn) / d + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  return { hue, saturation, lightness: l };
};

/** How far a colour is from grey, 0 to 1 (max minus min channel). Near 0 for ink, paper and stone. */
const chroma = ([r, g, b]: Rgb) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

/** Ember: the saturated warm orange the owner rejected (the old accent sat at hue 27 to 32). */
const isEmber = (rgb: Rgb) => {
  const { hue, saturation, lightness } = hueAndSaturation(rgb);
  return hue >= 18 && hue <= 50 && saturation >= 0.45 && lightness >= 0.25 && lightness <= 0.85;
};

/** Teal and cyan: the old node palette's blue-greens. */
const isTeal = (rgb: Rgb) => {
  const { hue, saturation, lightness } = hueAndSaturation(rgb);
  return hue >= 150 && hue <= 195 && saturation >= 0.3 && lightness >= 0.2 && lightness <= 0.85;
};

/** The `:root` block (light) or the `:root[data-theme="dark"]` block of index.css. */
const cssBlock = (themeName: ThemeName) => {
  const start = themeName === "light" ? indexCss.indexOf(":root {") : indexCss.indexOf(':root[data-theme="dark"] {');
  if (start < 0) throw new Error(`no ${themeName} block in index.css`);
  return indexCss.slice(start, indexCss.indexOf("}", start));
};

/** Reads a `--name: H S% L%` shadcn variable from a theme's block of index.css. */
const cssVar = (name: string, themeName: ThemeName = "light"): Rgb => {
  const match = cssBlock(themeName).match(new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
  if (!match) throw new Error(`--${name} not found in the ${themeName} block of index.css`);
  return hslToRgb(Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100);
};

const scale = (palette: Record<string, Record<string, string> | string>, name: string) => {
  const value = palette[name];
  if (!value || typeof value === "string") throw new Error(`${name} is not a colour scale`);
  return value;
};

const colorOf = (palette: Record<string, Record<string, string> | string>, name: string, shade?: string) => {
  const value = palette[name];
  const hex = typeof value === "string" ? value : shade ? value?.[shade] : undefined;
  if (!hex) throw new Error(`${name}-${shade} missing`);
  return hexToRgb(hex);
};

/** Every hex string reachable from a value (strings, arrays, plain objects). */
const collectHex = (value: unknown, out: string[] = []): string[] => {
  if (typeof value === "string") {
    for (const match of value.matchAll(/#[0-9a-f]{6}\b/gi)) out.push(match[0]);
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectHex(item, out));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectHex(item, out));
  }
  return out;
};

const SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"];
/** The Tailwind scales the app's class names actually use for chrome. */
const APP_SCALES = ["slate", "violet", "amber", "emerald", "cyan", "sky", "red", "rose"];

const PAPER = () => cssVar("background");
const CARD = () => cssVar("card");
const AA = 4.5;

/** A theme's canvas and card, from its CSS variables. */
const surfacesOf = (themeName: ThemeName) => ({ canvas: cssVar("background", themeName), card: cssVar("card", themeName) });

// ---------------------------------------------------------------- tests

describe("paper theme: no ember or teal token values remain", () => {
  it.each(THEMES)("the %s tables hold no ember or teal in the scales the app uses", (themeName) => {
    const offenders: string[] = [];
    for (const name of APP_SCALES) {
      for (const palette of [PALETTES[themeName].surface, PALETTES[themeName].text]) {
        const ramp = scale(palette, name);
        for (const shade of SHADES) {
          const hex = ramp[shade]!;
          const rgb = hexToRgb(hex);
          if (isEmber(rgb) || isTeal(rgb)) offenders.push(`${name}-${shade} ${hex}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it.each(THEMES)("the %s CSS variables hold no ember or teal", (themeName) => {
    const offenders = [...cssBlock(themeName).matchAll(/--([\w-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/g)]
      .filter(([, , h, s, l]) => {
        const rgb = hslToRgb(Number(h), Number(s) / 100, Number(l) / 100);
        return isEmber(rgb) || isTeal(rgb);
      })
      .map(([, name]) => name);
    expect(offenders).toEqual([]);
  });

  it("the scene themes and edge styles hold no ember or teal", () => {
    const hexes = [...collectHex(sceneTheme), ...collectHex(DEFAULT_EDGE_STYLES)];
    expect(hexes.length).toBeGreaterThan(10);
    const offenders = hexes.filter((hex) => isEmber(hexToRgb(hex)) || isTeal(hexToRgb(hex)));
    expect(offenders).toEqual([]);
  });

  it("the old ember and teal literals are gone from the theme files", () => {
    const retired = [
      "#ef852e", // ember highlight
      "#e36927", // ember selection
      "#cf9459", // ember hover tint
      "#c35500", // ember violet-500 remap
      "#39c3ae", // teal node hue
      "#2abfd4", // cyan node hue
      "#0a0a0f", // dark canvas
      "#cdd6ff", // cold rim light
      "32 85% 55%", // ember --primary / --ring
    ];
    for (const path of [TAILWIND_CONFIG_PATH, INDEX_CSS_PATH, SCENE_THEME_PATH]) {
      const source = readFileSync(path, "utf8").toLowerCase();
      for (const literal of retired) expect(source, `${literal} in ${path}`).not.toContain(literal);
    }
  });

  it("the ember-era scene names are gone, only role names remain (audit D9)", () => {
    expect(Object.keys(sceneTheme).filter((name) => /EMBER|CHARCOAL/.test(name))).toEqual([]);
  });

  it("the dead tokens stay deleted: the --scene-* variables, the white inset shadow, .glass-panel-sm (audit D4, D13)", () => {
    expect(indexCss).not.toMatch(/--scene-/);
    expect(indexCss).not.toContain(".glass-panel-sm");
    expect(Object.keys(tailwindConfig.theme.extend.boxShadow)).not.toContain("inset");
  });
});

describe("paper theme: paper, ink and one signal colour", () => {
  it("the page and the canvas are paper", () => {
    expect(luminance(PAPER())).toBeGreaterThan(0.8);
    expect(luminance(CARD())).toBeGreaterThan(luminance(PAPER()));
    expect(luminance(hexToRgb(sceneTheme.SCENE_BACKGROUND_COLOR))).toBeGreaterThan(0.8);
    expect(sceneTheme.SCENE_THEMES.light.background).toBe(sceneTheme.SCENE_BACKGROUND_COLOR);
  });

  it("the focus ring and the scene selection are the one signal colour", () => {
    const signal = hexToRgb(sceneTheme.SCENE_SIGNAL_COLOR);
    expect(sceneTheme.SCENE_SIGNAL_COLOR.toLowerCase()).toBe("#e0482a");
    expect(contrast(cssVar("ring"), signal)).toBeLessThan(1.05);
    expect(sceneTheme.SCENE_SELECTION_COLOR).toBe(sceneTheme.SCENE_SIGNAL_COLOR);
    // Non-text contrast (WCAG 1.4.11): a focus ring must stand 3:1 off the paper.
    expect(contrast(cssVar("ring"), PAPER())).toBeGreaterThanOrEqual(3);
  });

  it("the primary button is ink with paper text (the black Share button)", () => {
    expect(luminance(cssVar("primary"))).toBeLessThan(0.02);
    expect(contrast(cssVar("primary-foreground"), cssVar("primary"))).toBeGreaterThanOrEqual(AA);
  });

  it("kind colours are the territory hues, tinted with a sixth of ink on paper (#131, was half)", () => {
    expect([...sceneTheme.SCENE_NODE_TYPE_PALETTE]).toEqual([...TERRITORY_PALETTE]);
    // The brief asked for 15 to 20% ink instead of the prototype's 50%.
    expect(sceneTheme.SCENE_NODE_INK_TINT).toBeGreaterThanOrEqual(0.15);
    expect(sceneTheme.SCENE_NODE_INK_TINT).toBeLessThanOrEqual(0.2);
    expect(sceneTheme.SCENE_THEMES.light.node.color.tintAmount).toBe(sceneTheme.SCENE_NODE_INK_TINT);
    expect(sceneTheme.SCENE_THEMES.light.node.color.tintColor).toBe(sceneTheme.SCENE_NODE_TINT_INK_COLOR);
    // The dot colours themselves are pinned in Nodes/nodeDotColor.test.ts.
  });

  it("links are thin, low-contrast ink", () => {
    const rest = DEFAULT_EDGE_STYLES.default;
    expect(luminance(hexToRgb(rest.color))).toBeLessThan(0.02);
    expect(rest.opacity).toBeLessThanOrEqual(0.2);
  });

  it("light keeps the paper look's values exactly (#131 moved them onto variables)", () => {
    const { surface, text } = PALETTES.light;
    expect(scale(surface, "slate")["950"]).toBe("#f2efe8");
    expect(scale(surface, "slate")["900"]).toBe("#fffefa");
    expect(scale(surface, "violet")["500"]).toBe("#8b877c");
    expect(surface.white).toBe("#16150f");
    expect(scale(text, "slate")["500"]).toBe("#625e55");
    expect(scale(text, "amber")["300"]).toBe("#a5351f");
    expect(text.white).toBe("#16150f");
    expect(PALETTES.light.shadowInk).toBe("40 32 18");
  });
});

describe("dark theme (#131): the same calm design, inverted", () => {
  const dark = sceneTheme.SCENE_THEMES.dark;

  it("the canvas is deep ink, the same in the DOM and the scene, and cards sit a step lighter", () => {
    const canvas = cssVar("background", "dark");
    expect(luminance(canvas)).toBeLessThan(0.015);
    // The brief's range: about #16150f to #1c1b17.
    expect(luminance(canvas)).toBeGreaterThanOrEqual(luminance(hexToRgb("#16150f")));
    expect(luminance(canvas)).toBeLessThanOrEqual(luminance(hexToRgb("#1c1b17")));
    expect(contrast(hexToRgb(dark.background), canvas)).toBeLessThan(1.02);
    expect(luminance(cssVar("card", "dark"))).toBeGreaterThan(luminance(canvas));
    expect(luminance(cssVar("card", "dark"))).toBeLessThan(0.03);
  });

  it("text is paper-tinted, never pure white", () => {
    const text = cssVar("foreground", "dark");
    expect(luminance(text)).toBeGreaterThan(0.7);
    const [r, , b] = text;
    expect(r).toBeGreaterThan(b); // warm, like the paper
  });

  it("the signal is the same colour, lifted a little, and marks focus and selection", () => {
    const lifted = hexToRgb(dark.signal);
    const paperSignal = hexToRgb(sceneTheme.SCENE_SIGNAL_COLOR);
    expect(Math.abs(hueAndSaturation(lifted).hue - hueAndSaturation(paperSignal).hue)).toBeLessThan(5);
    expect(luminance(lifted)).toBeGreaterThan(luminance(paperSignal));
    expect(contrast(cssVar("ring", "dark"), lifted)).toBeLessThan(1.05);
    expect(dark.edge.selection).toBe(dark.signal);
    expect(contrast(cssVar("ring", "dark"), cssVar("background", "dark"))).toBeGreaterThanOrEqual(3);
    expect(contrast(cssVar("ring", "dark"), cssVar("card", "dark"))).toBeGreaterThanOrEqual(3);
  });

  it("the primary button is paper with ink text (the Share button, inverted)", () => {
    expect(luminance(cssVar("primary", "dark"))).toBeGreaterThan(0.8);
    expect(contrast(cssVar("primary-foreground", "dark"), cssVar("primary", "dark"))).toBeGreaterThanOrEqual(AA);
  });

  it("links are thin, low-contrast marks of the paper tone; grid lines stay quiet", () => {
    expect(luminance(hexToRgb(dark.edge.rest))).toBeGreaterThan(0.8);
    expect(dark.edge.restOpacity).toBeLessThanOrEqual(0.2);
    const canvas = hexToRgb(dark.background);
    expect(contrast(hexToRgb(dark.chrome.muted), canvas)).toBeLessThan(1.6);
    expect(contrast(hexToRgb(dark.chrome.border), canvas)).toBeGreaterThan(contrast(hexToRgb(dark.chrome.muted), canvas));
  });

  it("shadows are plain black on the dark canvas", () => {
    expect(PALETTES.dark.shadowInk).toBe("0 0 0");
  });
});

describe.each(THEMES)("%s theme: text passes WCAG AA on the canvas and on cards", (themeName) => {
  const { surface, text } = PALETTES[themeName];
  const { canvas, card } = surfacesOf(themeName);

  it.each([
    ["foreground", "background"],
    ["card-foreground", "card"],
    ["popover-foreground", "popover"],
    ["muted-foreground", "background"],
    ["muted-foreground", "card"],
    ["muted-foreground", "muted"],
    ["primary-foreground", "primary"],
    ["secondary-foreground", "secondary"],
    ["accent-foreground", "accent"],
    ["destructive-foreground", "destructive"],
  ])("--%s on --%s", (fg, bg) => {
    expect(contrast(cssVar(fg, themeName), cssVar(bg, themeName))).toBeGreaterThanOrEqual(AA);
  });

  it.each(["50", "100", "200", "300", "400", "500", "600"])("text-slate-%s", (shade) => {
    const color = colorOf(text, "slate", shade);
    expect(contrast(color, canvas)).toBeGreaterThanOrEqual(AA);
    expect(contrast(color, card)).toBeGreaterThanOrEqual(AA);
  });

  it.each(["50", "100", "200", "300", "400"])("text-violet-%s (accent text reads as the foreground)", (shade) => {
    const color = colorOf(text, "violet", shade);
    expect(contrast(color, canvas)).toBeGreaterThanOrEqual(AA);
    expect(contrast(color, card)).toBeGreaterThanOrEqual(AA);
  });

  it("text-white is the foreground, so dark-first light-on-dark classes read", () => {
    const white = colorOf(text, "white");
    expect(contrast(white, canvas)).toBeGreaterThanOrEqual(AA);
    expect(contrast(white, card)).toBeGreaterThanOrEqual(AA);
  });

  it.each(
    ["amber", "emerald", "cyan", "sky", "red", "rose", "blue", "indigo", "green", "fuchsia"].flatMap((name) =>
      ["100", "200", "300", "400", "500"].map((shade) => [name, shade] as const),
    ),
  )("text-%s-%s (status text)", (name, shade) => {
    const color = colorOf(text, name, shade);
    expect(contrast(color, canvas)).toBeGreaterThanOrEqual(AA);
    expect(contrast(color, card)).toBeGreaterThanOrEqual(AA);
  });

  it("solid accent buttons keep readable text", () => {
    // `bg-amber-500 text-slate-950` is the sample-graph call to action.
    for (const shade of ["500", "400"]) {
      expect(contrast(colorOf(text, "slate", "950"), colorOf(surface, "amber", shade))).toBeGreaterThanOrEqual(AA);
    }
    // `bg-violet-600 text-white` (error screens) and `bg-violet-500 text-white`.
    for (const shade of ["500", "600"]) {
      expect(contrast(colorOf(text, "white"), colorOf(surface, "violet", shade))).toBeGreaterThanOrEqual(AA);
    }
  });

  it("signal text (text-signal) reads on the canvas, cards, muted fills and the signal's own wash, in the signal's hue (audit D6)", () => {
    const signalText = cssVar("signal-text", themeName);
    const ring = cssVar("ring", themeName);
    // `bg-ring/10 text-signal`: a changed chip in the Mapping panel, over a card.
    const wash = card.map((c, i) => c * 0.9 + ring[i]! * 0.1) as unknown as Rgb;
    for (const bg of [canvas, card, cssVar("muted", themeName), wash]) {
      expect(contrast(signalText, bg)).toBeGreaterThanOrEqual(AA);
    }
    expect(Math.abs(hueAndSaturation(signalText).hue - hueAndSaturation(ring).hue)).toBeLessThan(2);
  });

  it("destructive text (text-destructive) reads on the canvas, cards and muted fills (audit D19)", () => {
    const destructiveText = cssVar("destructive-text", themeName);
    for (const bg of [canvas, card, cssVar("muted", themeName)]) {
      expect(contrast(destructiveText, bg)).toBeGreaterThanOrEqual(AA);
    }
  });

  it("a destructive button keeps its text on hover (hover:bg-destructive/90 over a card)", () => {
    const fill = cssVar("destructive", themeName);
    const hover = fill.map((c, i) => c * 0.9 + card[i]! * 0.1) as unknown as Rgb;
    expect(contrast(cssVar("destructive-foreground", themeName), hover)).toBeGreaterThanOrEqual(AA);
  });

  it("the caret in accent inputs is the foreground, not a pale fill tone", () => {
    expect(contrast(colorOf(text, "violet", "300"), card)).toBeGreaterThanOrEqual(AA);
  });
});

describe("theme tokens resolve per theme (#131)", () => {
  it.each(THEMES)("%s scene labels read on their pills, and pill borders stand off the canvas", (themeName) => {
    const { label, background } = sceneTheme.SCENE_THEMES[themeName];
    expect(contrast(hexToRgb(label.text), hexToRgb(label.background))).toBeGreaterThanOrEqual(AA);
    expect(contrast(hexToRgb(label.textSecondary), hexToRgb(label.descriptionBackground))).toBeGreaterThanOrEqual(AA);
    expect(contrast(hexToRgb(label.border), hexToRgb(background))).toBeGreaterThanOrEqual(3);
  });

  it.each(THEMES)("%s: the edge-hover endpoint outline (the highlight) stands off the canvas (audit D8)", (themeName) => {
    // `EdgeHoverNodeOutlines` wears `edge.highlight`, bound live (its own test follows a switch).
    // In dark it used to be the light ink: ink on the ink canvas, about 1.1:1.
    const { edge, background } = sceneTheme.SCENE_THEMES[themeName];
    expect(contrast(hexToRgb(edge.highlight), hexToRgb(background))).toBeGreaterThanOrEqual(3);
  });

  it.each(THEMES)("%s force gizmos are ink marks that stand off the canvas, never a stock hue (audit D14)", (themeName) => {
    const { gizmo, background } = sceneTheme.SCENE_THEMES[themeName];
    for (const hex of [gizmo.wire, gizmo.handle]) {
      expect(contrast(hexToRgb(hex), hexToRgb(background)), hex).toBeGreaterThanOrEqual(3);
      expect(chroma(hexToRgb(hex)), hex).toBeLessThan(0.1);
    }
  });

  it("class names point at variables, not at fixed colours", () => {
    expect(scale(theme.colors, "slate")["900"]).toBe("rgb(var(--color-slate-900) / <alpha-value>)");
    expect(scale(theme.textColor, "slate")["400"]).toBe("rgb(var(--text-slate-400) / <alpha-value>)");
    expect(scale(theme.caretColor, "violet")["300"]).toBe("rgb(var(--text-violet-300) / <alpha-value>)");
    expect(theme.colors.white).toBe("rgb(var(--color-white) / <alpha-value>)");
  });

  it("signal and destructive text have their own tokens, apart from the ring and the fill", () => {
    expect(theme.textColor.signal).toBe("hsl(var(--signal-text))");
    expect(scale(theme.textColor, "destructive").DEFAULT).toBe("hsl(var(--destructive-text))");
    expect(scale(theme.textColor, "destructive").foreground).toBe("hsl(var(--destructive-foreground))");
    expect(theme.colors.ring).toBe("hsl(var(--ring))");
    expect(scale(theme.colors, "destructive").DEFAULT).toBe("hsl(var(--destructive))");
  });

  it("the signal is a fill and border colour too (`bg-signal`, `border-signal/30`), while `text-signal` keeps the deeper text step", async () => {
    expect(theme.colors.signal).toBe("hsl(var(--ring))");
    const { css } = await postcss([
      tailwindcss({
        ...tailwindConfig,
        content: [{ raw: '<div class="bg-signal bg-signal/10 border-signal/30 hover:bg-signal/10 text-signal">' }],
      }),
    ]).process("@tailwind utilities;", { from: undefined });
    // Before, `signal` lived only under `textColor`, so these classes were never written and drew nothing.
    expect(css).toMatch(/\.bg-signal \{[^}]*hsl\(var\(--ring\)/);
    expect(css).toMatch(/\.bg-signal\\\/10 \{[^}]*hsl\(var\(--ring\) \/ 0\.1\)/);
    expect(css).toMatch(/\.border-signal\\\/30 \{[^}]*hsl\(var\(--ring\) \/ 0\.3\)/);
    expect(css).toMatch(/\.hover\\:bg-signal\\\/10:hover \{[^}]*hsl\(var\(--ring\) \/ 0\.1\)/);
    // Text stays on its own token, never the fill's value.
    expect(css).toMatch(/\.text-signal \{[^}]*hsl\(var\(--signal-text\)/);
    expect(css).not.toMatch(/\.text-signal \{[^}]*--ring/);
  });

  it("a bare ring (`ring-1`, `ring-2`) is the signal at full strength, never Tailwind's blue (audit D5)", async () => {
    const { css } = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: '<div class="ring-1">' }] })]).process(
      "@tailwind base; @tailwind utilities;",
      { from: undefined },
    );
    expect(css).toContain("--tw-ring-color: hsl(var(--ring) / 1)");
    expect(css).not.toMatch(/--tw-ring-color:[^;]*(blue|59 130 246|147 197 253)/);
  });

  it("Tailwind writes both themes' values and keys `dark:` off the same attribute", async () => {
    const { css } = await postcss([
      tailwindcss({
        ...tailwindConfig,
        content: [{ raw: '<div class="bg-slate-900/80 text-slate-400 border-white/10 shadow-lg dark:bg-slate-950">' }],
      }),
    ]).process("@tailwind base; @tailwind utilities;", { from: undefined });

    const block = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start, selector).toBeGreaterThan(-1);
      return css.slice(start, css.indexOf("}", start));
    };
    const light = block(":root");
    const dark = block(':root[data-theme="dark"]');
    const channels = (hex: string) => hexToRgb(hex).join(" ");

    expect(light).toContain(`--color-slate-900: ${channels("#fffefa")}`);
    expect(dark).toContain(`--color-slate-900: ${channels(scale(PALETTES.dark.surface, "slate")["900"]!)}`);
    expect(light).toContain(`--text-slate-400: ${channels(scale(PALETTES.light.text, "slate")["400"]!)}`);
    expect(dark).toContain(`--text-slate-400: ${channels(scale(PALETTES.dark.text, "slate")["400"]!)}`);
    expect(light).toContain("--shadow-ink: 40 32 18");
    expect(dark).toContain("--shadow-ink: 0 0 0");

    expect(css).toMatch(/\.bg-slate-900\\\/80 \{[^}]*rgb\(var\(--color-slate-900\) \/ 0\.8\)/);
    expect(css).toMatch(/\.text-slate-400 \{[^}]*rgb\(var\(--text-slate-400\)/);
    expect(css).toMatch(/\.border-white\\\/10 \{[^}]*rgb\(var\(--color-white\) \/ 0\.1\)/);
    expect(css).toMatch(/\.dark\\:bg-slate-950:where\(\[data-theme="dark"\]/);
    expect(css).not.toMatch(/:is\(\.dark \*\)/);
  });
});

describe("form controls focus in the signal, like buttons (audit D7)", () => {
  const controls: [string, ReactElement][] = [
    ["Input", createElement(Input)],
    ["Select", createElement(Select)],
    ["Textarea", createElement(Textarea)],
    ["Button", createElement(Button)],
  ];

  it.each(controls)("%s draws its focus ring in the signal, on keyboard focus", async (_name, element) => {
    const { css } = await postcss([
      tailwindcss({ ...tailwindConfig, content: [{ raw: renderToStaticMarkup(element) }] }),
    ]).process("@tailwind utilities;", { from: undefined });
    const focusRules = [...css.matchAll(/([^{}]*:focus[\w-]*)\s*\{([^}]*)\}/g)].map(([, selector, body]) => ({
      selector: selector!.trim(),
      body: body!,
    }));
    // Every ring colour a focus rule sets is the signal (Input and Select were ink, `ring-primary`).
    const ringColors = focusRules.flatMap(({ body }) => [...body.matchAll(/--tw-ring-color:\s*([^;\n]+)/g)].map((m) => m[1]!.trim()));
    expect(ringColors).toEqual(["hsl(var(--ring))"]);
    // And the ring is drawn on :focus-visible, the same trigger as a button's.
    expect(focusRules.some(({ selector, body }) => selector.endsWith(":focus-visible") && body.includes("--tw-ring-shadow"))).toBe(true);
  });
});

describe("paper theme: the scene has no glow", () => {
  it("post-processing mounts no bloom (paper would bloom into a white wash)", () => {
    const source = readFileSync(resolve(here, "PostProcessing.tsx"), "utf8");
    expect(source).not.toMatch(/\bBloom\b|SelectiveBloom|KernelSize/);
    // The composer stays: it owns render priority 1 (the view cube's HUD draws
    // after it) and keeps the renderer's tone mapping off.
    expect(source).toContain("<EffectComposer");
  });
});
