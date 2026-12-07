// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { HostTheme } from "./hostPort";
import {
  applyHostTheme,
  channels,
  clearHostTheme,
  contrastRatio,
  hostThemeTokens,
  hslTriplet,
  mix,
  parseCssColor,
  type Rgb,
} from "./themeFromHost";

/** A token back to a colour: `H S% L%` or `r g b`. */
const tokenRgb = (token: string | undefined): Rgb => {
  const parts = (token ?? "").split(" ").map((part) => Number.parseFloat(part));
  if (!token?.includes("%")) return [parts[0]!, parts[1]!, parts[2]!];
  const [h, s, l] = [parts[0]!, parts[1]! / 100, parts[2]! / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return [f(0), f(8), f(4)];
};

/** Obsidian's default themes, with the accents a viewer might pick. */
const OBSIDIAN_LIGHT = {
  background: "rgb(255, 255, 255)",
  surface: "rgb(246, 246, 246)",
  text: "rgb(34, 34, 34)",
  textMuted: "rgb(92, 92, 92)",
  textFaint: "rgb(171, 171, 171)",
  textAccent: "rgb(138, 92, 245)",
  onAccent: "rgb(255, 255, 255)",
  error: "rgb(233, 49, 71)",
};
const OBSIDIAN_DARK = {
  background: "rgb(30, 30, 30)",
  surface: "rgb(38, 38, 38)",
  text: "rgb(218, 218, 218)",
  textMuted: "rgb(179, 179, 179)",
  textFaint: "rgb(102, 102, 102)",
  textAccent: "rgb(160, 127, 250)",
  onAccent: "rgb(255, 255, 255)",
  error: "rgb(251, 70, 76)",
};
const ACCENTS = ["rgb(138, 92, 245)", "rgb(160, 127, 250)", "rgb(255, 212, 0)", "rgb(26, 35, 126)", "rgb(60, 179, 113)", "rgb(0, 0, 0)"];

describe("themeFromHost (plugin spec §9, R21)", () => {
  it("reads the colour forms getComputedStyle gives", () => {
    expect(parseCssColor("rgb(242, 239, 232)")).toEqual([242, 239, 232]);
    expect(parseCssColor("rgba(10, 20, 30, 0.5)")).toEqual([10, 20, 30]);
    expect(parseCssColor("rgb(10 20 30 / 50%)")).toEqual([10, 20, 30]);
    expect(parseCssColor("color(srgb 1 0.5 0)")).toEqual([255, 128, 0]);
    expect(parseCssColor("#fff")).toEqual([255, 255, 255]);
    expect(parseCssColor("not a colour")).toBeNull();
  });

  it("writes the app's own token formats", () => {
    expect(hslTriplet([242, 239, 232])).toBe("42 27.8% 92.9%");
    expect(channels([1, 2, 3])).toBe("1 2 3");
    expect(mix([255, 255, 255], [0, 0, 0], 0.5)).toEqual([128, 128, 128]);
  });

  it("maps Obsidian's roles onto the semantic tokens and the remapped scales", () => {
    const tokens = hostThemeTokens({
      mode: "dark",
      colors: {
        background: "rgb(30, 30, 30)",
        surface: "rgb(40, 40, 40)",
        text: "rgb(220, 220, 220)",
        textMuted: "rgb(150, 150, 150)",
        accent: "rgb(124, 58, 237)",
        onAccent: "rgb(255, 255, 255)",
      },
      fonts: { interface: "Inter, sans-serif" },
      radius: "8px",
    });
    expect(tokens["--background"]).toBe(hslTriplet([30, 30, 30]));
    expect(tokens["--color-slate-950"]).toBe("30 30 30");
    expect(tokens["--card"]).toBe(hslTriplet([40, 40, 40]));
    expect(tokens["--color-slate-900"]).toBe("40 40 40");
    expect(tokens["--foreground"]).toBe(hslTriplet([220, 220, 220]));
    expect(tokens["--text-slate-100"]).toBe("220 220 220");
    expect(tokens["--muted-foreground"]).toBe(hslTriplet([150, 150, 150]));
    expect(tokens["--color-slate-300"]).toBe(channels(mix([220, 220, 220], [30, 30, 30], 0.65)));
    expect(tokens["--ring"]).toBe(hslTriplet([124, 58, 237]));
    expect(tokens["--primary"]).toBe(hslTriplet([124, 58, 237]));
    expect(tokens["--primary-foreground"]).toBe(hslTriplet([255, 255, 255]));
    expect(tokens["--color-violet-500"]).toBe(channels(mix([124, 58, 237], [30, 30, 30], 0.35)));
    expect(tokens["--font-body"]).toBe("Inter, sans-serif");
    expect(tokens["--radius"]).toBe("8px");
    expect(tokens).not.toHaveProperty("--border");
  });

  it("lends nothing for a theme with no colours", () => {
    expect(hostThemeTokens({ mode: "light" })).toEqual({});
  });

  it("lays a see-through colour over the background, so a translucent border stays a light rule", () => {
    const tokens = hostThemeTokens({ mode: "light", colors: { background: "rgb(255, 255, 255)", border: "rgba(0, 0, 0, 0.5)" } });
    expect(tokens["--border"]).toBe(hslTriplet([128, 128, 128]));
    expect(tokens["--color-slate-800"]).toBe("128 128 128");
  });

  it.each([
    ["light", OBSIDIAN_LIGHT],
    ["dark", OBSIDIAN_DARK],
  ] as const)("keeps text on the accent, on violet fills and in every text shade readable in Obsidian's %s mode", (mode, colors) => {
    for (const accent of ACCENTS) {
      const tokens = hostThemeTokens({ mode, colors: { ...colors, accent } });
      const background = tokenRgb(tokens["--background"]);
      const surface = tokenRgb(tokens["--card"]);
      // `bg-primary text-primary-foreground`: the Share button, an accent fill.
      expect(contrastRatio(tokenRgb(tokens["--primary-foreground"]), tokenRgb(tokens["--primary"])), accent).toBeGreaterThanOrEqual(4.5);
      // `bg-violet-500 text-white` and its kin: text-white is the foreground, the fills are accent tints.
      for (const shade of [400, 500, 600]) {
        const fill = tokenRgb(tokens[`--color-violet-${shade}`]);
        expect(contrastRatio(tokenRgb(tokens["--text-white"]), fill), `${accent} violet-${shade}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ["--muted-foreground", "--text-slate-500", "--text-slate-600", "--signal-text", "--destructive-text"]) {
        for (const ground of [background, surface]) {
          expect(contrastRatio(tokenRgb(tokens[name]), ground), name).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("keeps the host's own text-on-accent when it already reads", () => {
    const tokens = hostThemeTokens({ mode: "dark", colors: { background: "rgb(30, 30, 30)", accent: "rgb(26, 35, 126)", onAccent: "rgb(255, 255, 255)" } });
    expect(tokens["--primary-foreground"]).toBe(hslTriplet([255, 255, 255]));
  });

  it("sets data-theme and the tokens on each root, and takes back a token the next theme lacks", () => {
    const root = document.createElement("div");
    applyHostTheme({ mode: "dark", colors: { background: "rgb(1, 2, 3)", border: "rgb(4, 5, 6)" } }, [root]);
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--border")).toBe(hslTriplet([4, 5, 6]));
    applyHostTheme({ mode: "light", colors: { background: "rgb(1, 2, 3)" } }, [root]);
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--border")).toBe("");
    expect(root.style.getPropertyValue("--background")).toBe(hslTriplet([1, 2, 3]));
  });

  it("gives an element back as it was: no tokens and no data-theme", () => {
    const root = document.createElement("div");
    root.style.setProperty("color", "red");
    const theme: HostTheme = { mode: "dark", colors: { background: "rgb(1, 2, 3)" }, radius: "8px" };
    applyHostTheme(theme, [root]);
    clearHostTheme([root]);
    expect(root.dataset.theme).toBeUndefined();
    expect(root.style.getPropertyValue("--background")).toBe("");
    expect(root.style.getPropertyValue("--radius")).toBe("");
    expect(root.style.getPropertyValue("color")).toBe("red");
  });
});
