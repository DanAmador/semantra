/**
 * The territory look, shared by the shader (`territoryShaders.ts`) and the CPU
 * hover pick (`territoryPick.ts`) so what you see and what you hover agree.
 * Distances are normalized: 1 is a node's full reach.
 */

/** Nodes fainter than this (hidden ones are 0) seed no territory. */
export const TERRITORY_MIN_SEED_OPACITY = 0.02;

/**
 * Whether a node seeds its Group's territory: it is drawn, or it is a member a fold hides behind
 * its hub (`kept`; ticket semantra/supernodes/045, owner ruling 2026-10-27). A folded Group keeps
 * its full territory, seeded from ALL its members' positions, so folding does not shrink it to the
 * hub. A node some other Query hides is not kept: it seeds nothing, as before. The shader
 * (`SEED_VERTEX_SHADER`) and every CPU reader of the seeds apply this one rule.
 */
export const seedsTerritory = (opacity: number, kept: boolean): boolean =>
  kept || opacity >= TERRITORY_MIN_SEED_OPACITY;

/** The fill is full strength up to here, then falls off softly to nothing at the reach. */
export const TERRITORY_FADE_START = 0.45;

/** Where the faint outer contour (the "coastline") runs. */
export const TERRITORY_CONTOUR_AT = 0.8;

/** The cursor is "in" a territory up to just past its contour. */
export const TERRITORY_PICK_REACH = 0.85;

/**
 * No node's territory is drawn wider than this share of the screen height,
 * so a node right in front of the camera cannot wash the whole view in one
 * colour.
 */
export const TERRITORY_MAX_REACH_SCREEN_FRACTION = 0.35;

/**
 * Fill opacity at rest, and how much a hovered territory strengthens / the
 * others fade. Tuned for the paper canvas (#128), after the grouping
 * prototype: a pastel needs about twice the alpha on paper that it did on the
 * dark canvas to read as a region.
 */
export const TERRITORY_FILL_ALPHA = 0.28;
export const TERRITORY_HOVER_FILL_BOOST = 0.75;
export const TERRITORY_HOVER_OTHERS_DIM = 0.5;

/**
 * Boundary line (where two groups meet) and contour opacities, at rest and
 * hovered. The lines are ink on paper, so they stay light at rest.
 */
export const TERRITORY_LINE_ALPHA = 0.3;
export const TERRITORY_LINE_HOVER_ALPHA = 0.55;
export const TERRITORY_CONTOUR_ALPHA = 0.13;
export const TERRITORY_CONTOUR_HOVER_ALPHA = 0.35;

/**
 * A nested Grouping (#124) draws two weights of boundary, after the grouping prototype: heavier
 * and wider between two families (top-level Groups), lighter between two regions of one family.
 * A flat Grouping keeps the single `TERRITORY_LINE_ALPHA`.
 */
export const TERRITORY_FAMILY_LINE_ALPHA = 0.42;
export const TERRITORY_INNER_LINE_ALPHA = 0.16;
/** The family boundary's width, as a multiple of the line width. */
export const TERRITORY_FAMILY_LINE_WIDTH = 1.5;

/** Line width in CSS pixels. */
export const TERRITORY_LINE_WIDTH_PX = 1;

/**
 * Added to a region's family index in the palette's alpha to mark it as pointed at by a legend
 * row (#129). Floats hold it and every family index exactly; the shader reads the family modulo
 * this.
 */
export const TERRITORY_MARK = 65536;

/**
 * How a territory is drawn on one canvas (#131). Light is the paper look above,
 * unchanged. Dark keeps the same hue order and nested-family shading but lifts
 * each colour's lightness and chroma (`palette`, see `territoryThemeHex`), lays
 * it on more thinly, and draws boundaries and the coastline in a light line, so
 * territories read as calm regions on the ink canvas rather than murky patches.
 */
export interface TerritoryThemeLook {
  fillAlpha: number;
  hoverFillBoost: number;
  hoverOthersDim: number;
  lineAlpha: number;
  lineHoverAlpha: number;
  contourAlpha: number;
  contourHoverAlpha: number;
  familyLineAlpha: number;
  innerLineAlpha: number;
  /** Boundaries and the coastline. */
  lineColor: string;
  /**
   * The palette shift for this canvas, in OKLCH: lightness becomes
   * `lightnessBase + lightnessScale * L` (order kept, so nested shades stay
   * apart) and chroma is multiplied by `chromaBoost` up to `maxChroma`. Null
   * draws the palette as it is.
   */
  palette: {
    lightnessBase: number;
    lightnessScale: number;
    chromaBoost: number;
    maxChroma: number;
  } | null;
}

export const TERRITORY_THEME_LOOKS: Readonly<Record<"light" | "dark", TerritoryThemeLook>> = {
  light: {
    fillAlpha: TERRITORY_FILL_ALPHA,
    hoverFillBoost: TERRITORY_HOVER_FILL_BOOST,
    hoverOthersDim: TERRITORY_HOVER_OTHERS_DIM,
    lineAlpha: TERRITORY_LINE_ALPHA,
    lineHoverAlpha: TERRITORY_LINE_HOVER_ALPHA,
    contourAlpha: TERRITORY_CONTOUR_ALPHA,
    contourHoverAlpha: TERRITORY_CONTOUR_HOVER_ALPHA,
    familyLineAlpha: TERRITORY_FAMILY_LINE_ALPHA,
    innerLineAlpha: TERRITORY_INNER_LINE_ALPHA,
    // Ink (#2a2923), the paper look's lines.
    lineColor: "#2a2923",
    palette: null,
  },
  dark: {
    // Thinner than paper's 0.28: a lifted colour needs less to read on ink.
    fillAlpha: 0.22,
    hoverFillBoost: TERRITORY_HOVER_FILL_BOOST,
    hoverOthersDim: TERRITORY_HOVER_OTHERS_DIM,
    lineAlpha: 0.24,
    lineHoverAlpha: 0.5,
    contourAlpha: 0.12,
    contourHoverAlpha: 0.3,
    familyLineAlpha: 0.34,
    innerLineAlpha: 0.14,
    // Paper (#f2efe8): light lines on the ink canvas.
    lineColor: "#f2efe8",
    palette: { lightnessBase: 0.4, lightnessScale: 0.6, chromaBoost: 1.7, maxChroma: 0.12 },
  },
};
