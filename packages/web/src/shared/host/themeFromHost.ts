import type { HostColorRole, HostTheme } from "./hostPort";

// Type-only: the Scene's colour table, which `hostSceneTheme` fills from the host (ticket 230).
import type { SceneTheme } from "@/features/scene/canvas/sceneTheme";

/**
 * A host's theme as the app's tokens (plugin spec §9, R21): the semantic tokens as `H S% L%`
 * triplets (index.css), the remapped Tailwind scales as `r g b` channels (tailwind.config.cjs), so
 * both the new semantic classes and the ~2,000 dark-first class names follow the host. Status hues
 * keep the app's ramps. A role the host omits leaves the app's token as it is.
 *
 * The app's text rule holds over the host's colours too (`paperTheme.test.ts`: every text shade
 * passes WCAG AA): a host text colour that does not read on the host's own grounds is eased toward
 * black or white until it does, and text on an accent or error fill is the host's own when it reads,
 * else the host's text or background colour, else black or white.
 */

export type Rgb = readonly [number, number, number];

const clamp = (value: number): number => Math.min(255, Math.max(0, Math.round(value)));

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/;
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%)?)?/;
const SRGB = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)(%)?)?/;

const alphaOf = (value: string | undefined, percent: string | undefined): number =>
  value === undefined ? 1 : Math.min(1, Math.max(0, Number(value) / (percent ? 100 : 1)));

/** A colour and its alpha, from the forms getComputedStyle gives. */
const parseCssColorAlpha = (value: string): { rgb: Rgb; alpha: number } | null => {
  const text = value.trim().toLowerCase();
  const hex = HEX.exec(text);
  if (hex) {
    const digits = hex[1]!.length === 3 ? [...hex[1]!].map((digit) => digit + digit).join("") : hex[1]!;
    return { rgb: [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)], alpha: 1 };
  }
  const rgb = RGB.exec(text);
  if (rgb) return { rgb: [clamp(Number(rgb[1])), clamp(Number(rgb[2])), clamp(Number(rgb[3]))], alpha: alphaOf(rgb[4], rgb[5]) };
  const srgb = SRGB.exec(text);
  if (srgb) {
    return {
      rgb: [clamp(Number(srgb[1]) * 255), clamp(Number(srgb[2]) * 255), clamp(Number(srgb[3]) * 255)],
      alpha: alphaOf(srgb[4], srgb[5]),
    };
  }
  return null;
};

export const parseCssColor = (value: string): Rgb | null => parseCssColorAlpha(value)?.rgb ?? null;

const round1 = (value: number): number => Math.round(value * 10) / 10;

export const hslTriplet = ([r, g, b]: Rgb): string => {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  let saturation = 0;
  if (delta !== 0) {
    saturation = delta / (1 - Math.abs(2 * lightness - 1));
    if (max === red) hue = ((green - blue) / delta) % 6;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return `${round1(hue)} ${round1(saturation * 100)}% ${round1(lightness * 100)}%`;
};

export const channels = ([r, g, b]: Rgb): string => `${r} ${g} ${b}`;

/** `share` of `a` over `b`. */
export const mix = (a: Rgb, b: Rgb, share: number): Rgb => [
  clamp(a[0] * share + b[0] * (1 - share)),
  clamp(a[1] * share + b[1] * (1 - share)),
  clamp(a[2] * share + b[2] * (1 - share)),
];

const linear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** The WCAG contrast ratio of two colours, 1 to 21. */
export const contrastRatio = (a: Rgb, b: Rgb): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};

/** WCAG AA for body text, with headroom for the `H S% L%` token's rounding. */
const AIM = 4.6;
const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

const worst = (color: Rgb, grounds: readonly Rgb[]): number => Math.min(...grounds.map((ground) => contrastRatio(color, ground)));
const pole = (grounds: readonly Rgb[]): Rgb => (worst(BLACK, grounds) >= worst(WHITE, grounds) ? BLACK : WHITE);

/** Text as the host gave it when it reads on every ground; else eased toward black or white just until it does. */
const legible = (text: Rgb, grounds: readonly Rgb[]): Rgb => {
  if (grounds.length === 0 || worst(text, grounds) >= AIM) return text;
  const end = pole(grounds);
  for (let step = 1; step <= 10; step += 1) {
    const eased = mix(end, text, step / 10);
    if (worst(eased, grounds) >= AIM) return eased;
  }
  return end;
};

/** Text on a fill: the first candidate that reads on it, else black or white, whichever reads better. */
const textOn = (fill: Rgb, candidates: readonly (Rgb | null)[]): Rgb =>
  candidates.find((candidate): candidate is Rgb => candidate !== null && contrastRatio(candidate, fill) >= AIM) ?? pole([fill]);

/** The low slate shades are ink tints: this much text over the background. */
const SLATE_INK_SHARE: Record<string, number> = { 100: 0.9, 200: 0.8, 300: 0.65, 400: 0.5, 500: 0.4, 600: 0.3 };
/** The old accent scale as tints of the host's accent over the background. */
const VIOLET_ACCENT_SHARE: Record<string, number> = {
  50: 0.9, 100: 0.8, 200: 0.65, 300: 0.5, 400: 0.4, 500: 0.35, 600: 0.3, 700: 0.25, 800: 0.2, 900: 0.15, 950: 0.1,
};

/** From 400 up the violet shades are solid fills under `text-white` (the foreground). */
const VIOLET_FILL_FROM = 400;

/**
 * One violet shade: `share` of the accent over the background. A fill shade takes less of the accent
 * when the foreground would not read on it (a bright yellow accent on a dark background).
 */
const violetTint = (accent: Rgb, background: Rgb, text: Rgb | null, shade: number, share: number): Rgb => {
  let percent = Math.round(share * 100);
  if (text && shade >= VIOLET_FILL_FROM) {
    while (percent > 0 && contrastRatio(text, mix(accent, background, percent / 100)) < AIM) percent -= 5;
  }
  return mix(accent, background, Math.max(0, percent) / 100);
};

export const hostThemeTokens =(theme: HostTheme): Record<string, string> => {
  const tokens: Record<string, string> = {};
  // A see-through colour is laid over the background (the background itself over the mode's own end).
  const parse = (role: HostColorRole, under: Rgb | null): Rgb | null => {
    const value = theme.colors?.[role];
    const parsed = value ? parseCssColorAlpha(value) : null;
    if (!parsed) return null;
    return parsed.alpha < 1 && under ? mix(parsed.rgb, under, parsed.alpha) : parsed.rgb;
  };
  const background = parse("background", theme.mode === "dark" ? BLACK : WHITE);
  const color = (role: HostColorRole): Rgb | null => parse(role, background);
  const hsl = (names: readonly string[], rgb: Rgb | null) => {
    if (rgb) for (const name of names) tokens[name] = hslTriplet(rgb);
  };
  const rgbChannels = (names: readonly string[], rgb: Rgb | null) => {
    if (rgb) for (const name of names) tokens[name] = channels(rgb);
  };
  const surface = color("surface");
  const text = color("text");
  const accent = color("accent");
  const error = color("error");
  const grounds = [background, surface].filter((ground): ground is Rgb => ground !== null);
  const readable = (role: HostColorRole): Rgb | null => {
    const rgb = color(role);
    return rgb ? legible(rgb, grounds) : null;
  };

  hsl(["--background"], background);
  rgbChannels(["--color-slate-950"], background);
  hsl(["--card", "--popover"], surface);
  rgbChannels(["--color-slate-900", "--text-slate-800", "--text-slate-900", "--text-slate-950"], surface);
  hsl(["--secondary", "--muted", "--accent"], color("backgroundAlt"));
  rgbChannels(["--color-slate-50"], color("backgroundAlt"));
  hsl(["--border"], color("border"));
  rgbChannels(["--color-slate-800"], color("border"));
  hsl(["--input"], color("borderHover"));
  rgbChannels(["--color-slate-700"], color("borderHover"));
  hsl(["--foreground", "--card-foreground", "--popover-foreground", "--secondary-foreground", "--accent-foreground"], text);
  // `white` is the foreground in the app (tailwind.config.cjs): `text-white` on a violet fill, `border-white/10`.
  rgbChannels(["--text-slate-50", "--text-slate-100", "--text-slate-200", "--color-white", "--text-white"], text);
  const muted = readable("textMuted");
  hsl(["--muted-foreground"], muted);
  rgbChannels(["--text-slate-300", "--text-slate-400", "--text-slate-500"], muted);
  rgbChannels(["--text-slate-600", "--text-slate-700"], readable("textFaint"));
  hsl(["--signal-text"], readable("textAccent"));
  hsl(["--ring", "--primary"], accent);
  if (accent) hsl(["--primary-foreground"], textOn(accent, [color("onAccent"), text, background]));
  hsl(["--destructive"], error);
  if (error) {
    hsl(["--destructive-foreground"], textOn(error, [color("onAccent"), text, background]));
    hsl(["--destructive-text"], legible(error, grounds));
  }
  if (text && background) {
    for (const [shade, share] of Object.entries(SLATE_INK_SHARE)) tokens[`--color-slate-${shade}`] = channels(mix(text, background, share));
  }
  if (accent && background) {
    for (const [shade, share] of Object.entries(VIOLET_ACCENT_SHARE)) {
      tokens[`--color-violet-${shade}`] = channels(violetTint(accent, background, text, Number(shade), share));
    }
  }
  if (theme.fonts?.interface) {
    tokens["--font-body"] = theme.fonts.interface;
    tokens["--font-display"] = theme.fonts.interface;
  }
  if (theme.fonts?.monospace) tokens["--font-mono"] = theme.fonts.monospace;
  if (theme.radius) tokens["--radius"] = theme.radius;
  return tokens;
};

const applied = new WeakMap<HTMLElement, string[]>();

/** The theme on each root: `data-theme` for the light or dark token block and `dark:` classes, then each token inline. */
export const applyHostTheme = (theme: HostTheme, roots: readonly HTMLElement[]): void => {
  const tokens = hostThemeTokens(theme);
  for (const root of roots) {
    root.dataset.theme = theme.mode;
    for (const name of applied.get(root) ?? []) {
      if (!(name in tokens)) root.style.removeProperty(name);
    }
    for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
    applied.set(root, Object.keys(tokens));
  }
};

/** Each root as it was before `applyHostTheme`: its tokens and `data-theme` taken back, its other styles kept. */
export const clearHostTheme = (roots: readonly HTMLElement[]): void => {
  for (const root of roots) {
    for (const name of applied.get(root) ?? []) root.style.removeProperty(name);
    applied.delete(root);
    delete root.dataset.theme;
  }
};

const hex = ([r, g, b]: Rgb): string => `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;

/** The host's colours as solid RGB: a see-through colour laid over the background, the background over the mode's own end. */
const solidHostColors = (theme: HostTheme): Partial<Record<HostColorRole, Rgb>> => {
  const solid: Partial<Record<HostColorRole, Rgb>> = {};
  const parse = (role: HostColorRole, under: Rgb | null): Rgb | null => {
    const value = theme.colors?.[role];
    const parsed = value ? parseCssColorAlpha(value) : null;
    if (!parsed) return null;
    return parsed.alpha < 1 && under ? mix(parsed.rgb, under, parsed.alpha) : parsed.rgb;
  };
  const background = parse("background", theme.mode === "dark" ? BLACK : WHITE);
  if (background) solid.background = background;
  for (const role of Object.keys(theme.colors ?? {}) as HostColorRole[]) {
    if (role === "background") continue;
    const rgb = parse(role, background);
    if (rgb) solid[role] = rgb;
  }
  return solid;
};

/**
 * Links at rest in the host's graph-line colour. Obsidian draws its own at full strength, but the
 * Scene draws many more links, so they stay partly see-through.
 */
export const HOST_EDGE_REST_OPACITY = 0.6;
/** How much of the host's graph-node colour every dot takes, over its kind colour. */
export const HOST_NODE_TINT = 0.25;

/**
 * The Scene's colours from a host's theme (ticket 230): the canvas is the host's background, the
 * strongest marks its text, links its graph-line colour, dots lean toward its graph-node colour and
 * the signal is its focused-node colour (else its accent). Labels and chrome take its surfaces and
 * borders. A role the host omits keeps `base`, the Scene's own table for the host's mode.
 */
export const hostSceneTheme = (theme: HostTheme, base: SceneTheme): SceneTheme => {
  const solid = solidHostColors(theme);
  const pick = (role: HostColorRole, fallback: string): string => {
    const rgb = solid[role];
    return rgb ? hex(rgb) : fallback;
  };
  const background = pick("background", base.background);
  const ink = pick("text", base.ink);
  const signal = solid.graphFocused ? hex(solid.graphFocused) : pick("accent", base.signal);
  const hoverTint = pick("textMuted", base.hoverTint);
  const inkOver = (share: number, fallback: string): string =>
    solid.text && solid.background ? hex(mix(solid.text, solid.background, share)) : fallback;
  return {
    ...base,
    name: theme.mode,
    background,
    ink,
    signal,
    inkText: pick("background", base.inkText),
    hoverTint,
    node: {
      ...base.node,
      color: {
        ...base.node.color,
        tintColor: pick("graphNode", base.node.color.tintColor),
        tintAmount: solid.graphNode ? HOST_NODE_TINT : base.node.color.tintAmount,
      },
      rim: solid.text ? { ...base.node.rim, tone: ink, hoverTone: ink } : base.node.rim,
      emphasisTone: solid.text ? ink : base.node.emphasisTone,
    },
    edge: {
      rest: solid.graphLine ? hex(solid.graphLine) : solid.text ? ink : base.edge.rest,
      restOpacity: solid.graphLine ? HOST_EDGE_REST_OPACITY : base.edge.restOpacity,
      highlight: solid.text ? ink : base.edge.highlight,
      selection: signal,
    },
    chrome: { muted: pick("border", base.chrome.muted), border: pick("borderHover", base.chrome.border) },
    label: {
      text: ink,
      textSecondary: hoverTint,
      background: pick("surface", base.label.background),
      descriptionBackground: pick("backgroundAlt", base.label.descriptionBackground),
      border: pick("borderHover", base.label.border),
    },
    ramp: {
      950: pick("backgroundAlt", base.ramp[950]),
      900: pick("surface", base.ramp[900]),
      800: pick("border", base.ramp[800]),
      700: pick("borderHover", base.ramp[700]),
      600: inkOver(0.3, base.ramp[600]),
      500: inkOver(0.45, base.ramp[500]),
      400: inkOver(0.55, base.ramp[400]),
    },
    gizmo: { wire: ink, handle: hoverTint },
  };
};
