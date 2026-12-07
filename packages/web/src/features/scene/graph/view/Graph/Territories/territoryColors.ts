import { TERRITORY_THEME_LOOKS } from "./territoryLook";

import type { GroupTone } from "@/entities/query/model/grouping";
import { OKLAB_GLSL, hexToOklab, oklabToHex } from "@/features/scene/canvas/oklab";
import type { SceneThemeName } from "@/features/scene/canvas/sceneTheme";

/**
 * The territory palette: calm paper-and-ink hues, muted and roughly
 * equal in lightness (OKLCH L 0.64 to 0.82, chroma at most 0.065), so a
 * low-alpha fill reads as a tinted region and the saturated node colours
 * stay on top. No ember orange and no teal: the owner rejected that look.
 * Ordered so neighbouring indices differ most.
 */
export const TERRITORY_PALETTE = [
  "#89a7cd", // ink blue   oklch(72% 0.065 255)
  "#cdc699", // wheat      oklch(82% 0.06 100)
  "#c9949f", // dusty rose oklch(72% 0.065 5)
  "#97b997", // sage       oklch(75% 0.06 145)
  "#b1a2ce", // lavender   oklch(74% 0.065 300)
  "#bdb6ae", // stone      oklch(78% 0.014 75)
  "#89916b", // moss       oklch(64% 0.055 118)
  "#a87d99", // mauve      oklch(64% 0.065 340)
] as const;

/** An OKLCH colour (lightness 0 to 1, chroma, hue in degrees) as `#rrggbb`. */
const oklchHex = (lightness: number, chroma: number, hue: number): string => {
  const radians = (hue * Math.PI) / 180;
  return oklabToHex([lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)]);
};

/**
 * The ramp a Band Group takes instead of the category palette (#211, owner ruling 7 on #209),
 * in the palette's paper-and-ink key: muted, lightness ordered, so a Band reads as more or less of
 * one thing. Ink blue, light (0) to dark (1).
 */
const BAND_RAMPS = {
  /** Ink blue: lightness 0.88 to 0.56, chroma 0.03 to 0.085. */
  oneHue: { hue: 255, light: 0.88, dark: 0.56, chromaLight: 0.03, chromaDark: 0.085 },
  /** A node with no value: a light grey, clear of the ramp. */
  neutral: { lightness: 0.84, chroma: 0.004, hue: 75 },
} as const;

/**
 * A Band Group's colour from its place on its key's ramp (`GroupTone`, set by the Grouping's
 * membership). The territories draw it, and the Legend shows it through the colours the
 * territories layer publishes (`features/shell/console/groupColors.ts`). Changing a Group's
 * colour by hand is #213's; it would override this per Group.
 */
export const bandToneHex = (tone: GroupTone): string => {
  switch (tone.ramp) {
    case "one-hue": {
      const { hue, light, dark, chromaLight, chromaDark } = BAND_RAMPS.oneHue;
      const at = Math.min(1, Math.max(0, tone.at));
      return oklchHex(light + (dark - light) * at, chromaLight + (chromaDark - chromaLight) * at, hue);
    }
    case "neutral": {
      const { lightness, chroma, hue } = BAND_RAMPS.neutral;
      return oklchHex(lightness, chroma, hue);
    }
  }
};

/**
 * A territory colour as drawn on a canvas (#131). On paper, the colour itself.
 * On the dark canvas, the same hue with its lightness lifted and its chroma
 * raised (`TERRITORY_THEME_LOOKS.dark.palette`), keeping lightness order so a
 * nested family's tints and shades stay apart. The display shader applies the
 * same shift per pixel (`TERRITORY_THEME_COLOR_GLSL`); keep the two in step.
 */
export const territoryThemeHex = (hex: string, themeName: SceneThemeName): string => {
  const shift = TERRITORY_THEME_LOOKS[themeName].palette;
  if (!shift) return hex;
  const [lightness, a, b] = hexToOklab(hex);
  const chroma = Math.hypot(a, b);
  const scale = chroma > 1e-5 ? Math.min(chroma * shift.chromaBoost, shift.maxChroma) / chroma : 0;
  return oklabToHex([shift.lightnessBase + shift.lightnessScale * lightness, a * scale, b * scale]);
};

/** The palette per canvas, same hue order: light is `TERRITORY_PALETTE` itself. */
export const TERRITORY_PALETTES: Readonly<Record<SceneThemeName, readonly string[]>> = {
  light: TERRITORY_PALETTE,
  dark: TERRITORY_PALETTE.map((hex) => territoryThemeHex(hex, "dark")),
};

/**
 * GLSL twin of `territoryThemeHex`, on the palette texture's linear colours.
 * `uPaletteShift` is 0 on paper (the colour passes through) and 1 on dark.
 */
export const TERRITORY_THEME_COLOR_GLSL = /* glsl */ `
uniform float uPaletteShift;
uniform float uPaletteLightnessBase;
uniform float uPaletteLightnessScale;
uniform float uPaletteChromaBoost;
uniform float uPaletteMaxChroma;

${OKLAB_GLSL}

vec3 territoryThemeColor(vec3 linearColor) {
  if (uPaletteShift < 0.5) return linearColor;
  vec3 lab = oklabFromLinear(linearColor);
  float chroma = length(lab.yz);
  float scale = chroma > 1e-5 ? min(chroma * uPaletteChromaBoost, uPaletteMaxChroma) / chroma : 0.0;
  lab.yz *= scale;
  lab.x = uPaletteLightnessBase + uPaletteLightnessScale * lab.x;
  return clamp(linearFromOklab(lab), 0.0, 1.0);
}
`;

const INK = [0x3a, 0x3a, 0x40] as const;
const PAPER = [0xf2, 0xef, 0xe8] as const;

const toHex = (channels: readonly number[]): string =>
  `#${channels.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("")}`;

const mixHex = (hex: string, toward: readonly number[], amount: number): string => {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return toHex(channels.map((c, i) => c + (toward[i]! - c) * amount));
};

/**
 * The colour for a hue index. Indices past the palette (only a group touching
 * more groups than there are hues ever needs one) reuse a palette hue, darker
 * or lighter per tier, so every index maps to a distinct colour.
 */
export const territoryColorHex = (hueIndex: number): string => {
  const size = TERRITORY_PALETTE.length;
  const base = TERRITORY_PALETTE[((hueIndex % size) + size) % size]!;
  const tier = Math.floor(Math.max(0, hueIndex) / size);
  if (tier === 0) return base;
  const amount = Math.min(0.7, 0.3 * Math.ceil(tier / 2) - (tier % 2 === 0 ? 0.1 : 0));
  return tier % 2 === 1 ? mixHex(base, INK, amount) : mixHex(base, PAPER, amount);
};

/**
 * A nested Grouping's inner region, as a tint or shade of its family's hue (after the grouping
 * prototype): rank 0, the family's largest region, keeps the hue; odd ranks mix toward paper and
 * even ranks toward ink, each step further, so neighbouring ranks read apart and every rank of one
 * family differs (while it has fewer ranks than a byte can tell apart).
 */
export const territoryShadeHex = (hex: string, rank: number): string => {
  if (!(rank > 0)) return hex;
  const step = Math.ceil(rank / 2);
  // Each step closes part of the gap to a ceiling, so ranks never repeat and never reach
  // paper or ink: 0.18, 0.29, 0.35... toward paper; 0.09, 0.15, 0.20... toward ink.
  return rank % 2 === 1
    ? mixHex(hex, PAPER, 0.45 * (1 - 0.6 ** step))
    : mixHex(hex, INK, 0.3 * (1 - 0.7 ** step));
};

/** Symmetric, in-range, self-free neighbour sets. */
const normalizeAdjacency = (adjacency: readonly (readonly number[])[]): Set<number>[] => {
  const count = adjacency.length;
  const sets = Array.from({ length: count }, () => new Set<number>());
  adjacency.forEach((neighbours, i) => {
    for (const j of neighbours) {
      if (!Number.isInteger(j) || j < 0 || j >= count || j === i) continue;
      sets[i]!.add(j);
      sets[j]!.add(i);
    }
  });
  return sets;
};

/**
 * Smallest-last (degeneracy) order: repeatedly remove the group with the fewest
 * remaining neighbours, lowest index on ties. Colouring in the reverse of this
 * order means each group meets at most `degeneracy` already-coloured
 * neighbours, which is at most 5 for any planar map.
 */
const smallestLastOrder = (sets: readonly Set<number>[]): number[] => {
  const count = sets.length;
  const degree = sets.map((set) => set.size);
  const maxDegree = degree.reduce((max, d) => Math.max(max, d), 0);
  const buckets = Array.from({ length: maxDegree + 1 }, () => new Set<number>());
  degree.forEach((d, i) => buckets[d]!.add(i));
  const removed = new Uint8Array(count);
  const order: number[] = [];

  for (let step = 0; step < count; step += 1) {
    let d = 0;
    while (buckets[d]!.size === 0) d += 1;
    let next = Number.POSITIVE_INFINITY;
    for (const candidate of buckets[d]!) if (candidate < next) next = candidate;
    buckets[d]!.delete(next);
    removed[next] = 1;
    order.push(next);
    for (const neighbour of sets[next]!) {
      if (removed[neighbour]) continue;
      buckets[degree[neighbour]!]!.delete(neighbour);
      degree[neighbour]! -= 1;
      buckets[degree[neighbour]!]!.add(neighbour);
    }
  }
  return order;
};

/** Union of two neighbour lists over the same groups: symmetric input stays symmetric; sorted, no duplicates. */
export const unionAdjacency = (
  a: readonly (readonly number[])[],
  b: readonly (readonly number[])[],
): number[][] =>
  Array.from({ length: Math.max(a.length, b.length) }, (_unused, i) =>
    [...new Set([...(a[i] ?? []), ...(b[i] ?? [])])].sort((x, y) => x - y),
  );

/**
 * Greedy colouring over group adjacency: adjacent groups never share a hue
 * index. Deterministic for the same input.
 *
 * `previousHues` (per group index, from the last colouring) keeps colours
 * stable: a group keeps its old hue unless a neighbour that already kept it
 * holds the same one, so a layout that breathes, or one new contact, repaints
 * as few territories as possible. Groups without a keepable hue are coloured
 * in smallest-last order, each taking the least used palette hue its
 * neighbours leave free (lowest index on ties), which spreads hues across the
 * map. Only a group touching more groups than the palette has hues gets a
 * shade tier (index >= palette size).
 */
export const assignTerritoryHues = (
  adjacency: readonly (readonly number[])[],
  previousHues?: ReadonlyArray<number | undefined>,
): number[] => {
  const sets = normalizeAdjacency(adjacency);
  const paletteSize = TERRITORY_PALETTE.length;
  const hues = new Array<number>(sets.length).fill(-1);
  const usage = new Array<number>(paletteSize).fill(0);
  const take = (group: number, hue: number) => {
    hues[group] = hue;
    if (hue < paletteSize) usage[hue]! += 1;
  };

  // Keep what still fits, in index order (largest groups first).
  if (previousHues) {
    for (let group = 0; group < sets.length; group += 1) {
      const previous = previousHues[group];
      if (previous === undefined || !Number.isInteger(previous) || previous < 0) continue;
      let clashes = false;
      for (const neighbour of sets[group]!) {
        if (hues[neighbour] === previous) {
          clashes = true;
          break;
        }
      }
      if (!clashes) take(group, previous);
    }
  }

  const order = smallestLastOrder(sets);
  for (let k = order.length - 1; k >= 0; k -= 1) {
    const group = order[k]!;
    if (hues[group]! >= 0) continue;
    const taken = new Set<number>();
    for (const neighbour of sets[group]!) if (hues[neighbour]! >= 0) taken.add(hues[neighbour]!);

    let pick = -1;
    for (let hue = 0; hue < paletteSize; hue += 1) {
      if (taken.has(hue)) continue;
      if (pick === -1 || usage[hue]! < usage[pick]!) pick = hue;
    }
    if (pick === -1) {
      pick = paletteSize;
      while (taken.has(pick)) pick += 1;
    }
    take(group, pick);
  }
  return hues;
};
