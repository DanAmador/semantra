/**
 * Scene visual theme constants: paper and ink (#128).
 *
 * The scene looks like the grouping prototype
 * (`.scratch/hierarchy/prototypes/grouping-ui`): a paper canvas, small ink
 * dots, thin low-contrast ink links, and ONE signal colour for selection.
 * Three.js materials take raw hex strings, not Tailwind classes, so this file
 * mirrors the DOM tokens (`index.css`, `tailwind.config.cjs`) for the canvas.
 * `paperTheme.test.ts` keeps both sides free of ember and teal.
 *
 * Light and dark (#131): the named constants are the light values. The
 * per-theme tables (`SCENE_THEMES`, at the end) are what the scene reads,
 * through `useSceneTheme()`.
 */

/** The paper the scene is drawn on (the DOM's `--background`). */
export const SCENE_PAPER_COLOR = "#f2efe8";

/** Ink: the darkest text and marks. */
export const SCENE_INK_COLOR = "#16150f";

/** The one signal colour: selection and focus, used sparingly. */
export const SCENE_SIGNAL_COLOR = "#e0482a";

/** Backdrop color. */
export const SCENE_BACKGROUND_COLOR = SCENE_PAPER_COLOR;


/**
 * Kind colours. Each kind's colour is a territory hue (the same palette and
 * order as `Territories/territoryColors.ts`). The node shader
 * (`InstancedNodesMaterial`, mirrored by `Nodes/nodeDotColor.ts`) turns
 * whatever kind colour a node has, from this palette, the ontology or the
 * viewer, into a dot that reads on the active canvas: more chroma than the
 * hue itself, a lightness band per theme, and a touch of ink on paper.
 * Legends and swatches show the hue itself, as the prototype's do. The
 * DEFAULT type-color pool for fresh sources/types in `graphVisualStyleStore.ts`.
 */
export const SCENE_NODE_TYPE_PALETTE = [
  "#89a7cd", // ink blue
  "#cdc699", // wheat
  "#c9949f", // dusty rose
  "#97b997", // sage
  "#b1a2ce", // lavender
  "#bdb6ae", // stone
  "#89916b", // moss
  "#a87d99", // mauve
] as const;

/** The ink a node's kind colour is tinted with on paper (the prototype's #2a2923). */
export const SCENE_NODE_TINT_INK_COLOR = "#2a2923";

/**
 * How much of that ink a dot takes on paper (#131). The prototype took half,
 * which read as muted olive, plum and slate; a sixth keeps the dots in the
 * paper-and-ink family while their hue carries.
 */
export const SCENE_NODE_INK_TINT = 0.15;

/**
 * Default/untyped node colour: a warm stone grey. On paper it draws as a
 * quiet warm grey dot, on the dark canvas as a light stone one.
 */
export const SCENE_DEFAULT_NODE_COLOR = "#847f73";

/** Edges at rest: ink at low opacity, the prototype's thin links. */
export const SCENE_EDGE_REST_COLOR = SCENE_INK_COLOR;
/** Edges-at-rest opacity (the prototype draws its links at 0.13). */
export const SCENE_EDGE_REST_OPACITY = 0.14;

/**
 * Highlight (query payload / path / hover preview): ink emphasis. Stronger ink
 * and width, not a hue, so the signal stays reserved for selection.
 */
export const SCENE_HIGHLIGHT_COLOR = SCENE_INK_COLOR;

/** Selection: the signal. */
export const SCENE_SELECTION_COLOR = SCENE_SIGNAL_COLOR;

/** Text on highlight fills (e.g. the hover edge-label pill): paper on ink. */
export const SCENE_HIGHLIGHT_INK_COLOR = "#fffefa";

/**
 * Hover/interaction tint for chrome that reacts to the pointer, e.g. the
 * viewcube's hovered face (`ViewCube.tsx`): ink, like the prototype's hovers.
 * Not for chrome that renders whether or not the viewer is interacting (e.g.
 * the always-on origin grid, `CanvasElements.tsx`), which uses
 * `SCENE_CHROME_BORDER_COLOR`/`SCENE_CHROME_MUTED_COLOR`.
 */
export const SCENE_HOVER_TINT_COLOR = "#57544b";

/**
 * Failure marker on scene chrome (e.g. the sequence timeline's partially-failed-block
 * pip). A red kept apart from the signal, matching the DOM's `--destructive`.
 */
export const SCENE_DANGER_COLOR = "#b42318";

/** Node-status marker glyphs (pin / collapsed-group badges): ink with a paper outline. */
export const SCENE_STATUS_MARKER_PIN_COLOR = "#2a2923";
export const SCENE_STATUS_MARKER_PIN_OUTLINE = "#fffefa";
export const SCENE_STATUS_MARKER_GROUP_COLOR = SCENE_INK_COLOR;
export const SCENE_STATUS_MARKER_GROUP_OUTLINE = "#fffefa";

/**
 * Scene UI chrome (not data): the paper ramp, mirroring the DOM's remapped
 * Tailwind `slate` surfaces. 950 and 900 are surfaces (paper, card), 800 and
 * 700 are rules, 600 to 400 are muted marks. Chrome only, never node/edge
 * data hues. Extend this ramp rather than adding another for the same role.
 */
export const SCENE_PAPER_RAMP = {
  950: "#f9f8f3",
  900: "#fffefa",
  800: "#efece4",
  700: "#dcd8cc",
  600: "#c9c4b6",
  500: "#aaa597",
  400: "#8b877c",
} as const;

/** At-rest / muted chrome (grid lines, inactive legend swatches, resting viewcube faces). */
export const SCENE_CHROME_MUTED_COLOR = SCENE_PAPER_RAMP[600];

/** At-rest chrome that needs contrast against the paper (label pill borders, viewcube silhouette edges). */
export const SCENE_CHROME_BORDER_COLOR = SCENE_PAPER_RAMP[400];

/** Primary text on scene chrome (label pills): ink. */
export const SCENE_LABEL_TEXT_COLOR = SCENE_INK_COLOR;

/** Label pill fill (`DraggableLabel.tsx`): paper. */
export const SCENE_LABEL_BACKGROUND_COLOR = SCENE_PAPER_RAMP[950];

/**
 * Hover-only description sub-pill fill (`LabelDescriptionPill.tsx`), one ramp
 * step off the main label pill so it still reads as its own secondary surface.
 */
export const SCENE_LABEL_DESCRIPTION_BACKGROUND_COLOR = SCENE_PAPER_RAMP[800];

/** Secondary text on scene chrome (the label description sub-line): ink-3, 6.6:1 on paper. */
export const SCENE_LABEL_TEXT_SECONDARY_COLOR = "#57544b";

// ---------------------------------------------------------------------------
// Light and dark (#131). The constants above are the light (paper) values and
// stay for the scene chrome that reads them directly. The scene itself reads
// the active theme's table below through `useSceneTheme()`, so the canvas,
// links, the origin grid, the node look, hover and the selection signal
// all switch without a reload.
// ---------------------------------------------------------------------------

export type SceneThemeName = "light" | "dark";

/**
 * How a node's kind colour becomes the dot drawn on the canvas (see
 * `Nodes/nodeDotColor.ts`, which the shader mirrors). Lightness and chroma
 * are OKLCH, so every hue gets the same treatment.
 */
export interface NodeColorLook {
  /** The kind colour's chroma is multiplied by this... */
  chromaBoost: number;
  /** ...up to this cap, so a saturated ontology colour stays calm. */
  maxChroma: number;
  /** The lightness band a dot is held in, so it always reads on this canvas. */
  minLightness: number;
  maxLightness: number;
  /** A touch of the canvas's own ink keeps the dots in the family. */
  tintColor: string;
  tintAmount: number;
}

/**
 * The thin rim around every dot, drawn in the node shader (no lighting). At
 * rest it is the dot's own hue, darker on paper and lighter on ink; hover and
 * preview widen it and push it toward `hoverTone`; selection makes it the
 * signal ring. Widths are in "facing" units: the rim covers the part of the
 * sphere that faces the camera less than this (0.4 is roughly the outer 8% of
 * the dot's radius, 0.8 its outer 40%).
 */
export interface NodeRimLook {
  /** Rest rim = mix(dot × shade, tone, toneAmount). */
  shade: number;
  tone: string;
  toneAmount: number;
  hoverTone: string;
  hoverToneAmount: number;
  width: number;
  hoverWidth: number;
  selectedWidth: number;
}

export interface SceneTheme {
  name: SceneThemeName;
  /** Canvas colour. */
  background: string;
  /** The strongest mark: ink on paper, paper on the dark canvas. */
  ink: string;
  /** The one signal colour: selection and focus. */
  signal: string;
  /** Text on an `ink` fill (the edge hover pill): paper on paper's ink, ink on the dark theme's paper. */
  inkText: string;
  /** Pointer-hover tint for scene chrome that reacts to the cursor (the view cube's faces). */
  hoverTint: string;
  node: {
    color: NodeColorLook;
    rim: NodeRimLook;
    /** Hover and preview lift the dot's body a little toward this tone... */
    emphasisTone: string;
    /** ...by this much at full hover. */
    emphasisAmount: number;
    /** How much colour a fully dimmed node keeps before it fades into the canvas. */
    dimPresence: number;
  };
  edge: {
    rest: string;
    restOpacity: number;
    /** Highlight and hover: stronger marks of the foreground, not a hue. */
    highlight: string;
    selection: string;
  };
  /** Always-on chrome such as the origin grid: `muted` lines and `border` sections. */
  chrome: { muted: string; border: string };
  /**
   * Node label pills and other scene chrome drawn over the canvas (labels, the
   * view cube, the sequence strip).
   */
  label: { text: string; textSecondary: string; background: string; descriptionBackground: string; border: string };
  /** The chrome ramp (950 and 900 surfaces, 800 and 700 rules, 600 to 400 muted marks). */
  ramp: Readonly<Record<keyof typeof SCENE_PAPER_RAMP, string>>;
  /**
   * The force gizmos (the Physics panel's Gizmos switch): `wire` draws the radial force's shell
   * and a gravity sink's core, `handle` the sink's drag handle. Chrome, not data, so ink and a
   * muted step of it, never a stock hue (audit D14).
   */
  gizmo: { wire: string; handle: string };
}

const LIGHT_SCENE_THEME: SceneTheme = {
  name: "light",
  background: SCENE_BACKGROUND_COLOR,
  ink: SCENE_INK_COLOR,
  signal: SCENE_SIGNAL_COLOR,
  inkText: SCENE_HIGHLIGHT_INK_COLOR,
  hoverTint: SCENE_HOVER_TINT_COLOR,
  node: {
    color: {
      chromaBoost: 1.8,
      maxChroma: 0.15,
      minLightness: 0.56,
      maxLightness: 0.67,
      tintColor: SCENE_NODE_TINT_INK_COLOR,
      tintAmount: SCENE_NODE_INK_TINT,
    },
    rim: {
      shade: 0.68,
      tone: SCENE_INK_COLOR,
      toneAmount: 0,
      hoverTone: SCENE_INK_COLOR,
      hoverToneAmount: 0.75,
      width: 0.4,
      hoverWidth: 0.58,
      selectedWidth: 0.8,
    },
    emphasisTone: SCENE_INK_COLOR,
    emphasisAmount: 0.12,
    dimPresence: 0.45,
  },
  edge: {
    rest: SCENE_EDGE_REST_COLOR,
    restOpacity: SCENE_EDGE_REST_OPACITY,
    highlight: SCENE_HIGHLIGHT_COLOR,
    selection: SCENE_SELECTION_COLOR,
  },
  chrome: { muted: SCENE_CHROME_MUTED_COLOR, border: SCENE_CHROME_BORDER_COLOR },
  label: {
    text: SCENE_LABEL_TEXT_COLOR,
    textSecondary: SCENE_LABEL_TEXT_SECONDARY_COLOR,
    background: SCENE_LABEL_BACKGROUND_COLOR,
    descriptionBackground: SCENE_LABEL_DESCRIPTION_BACKGROUND_COLOR,
    border: SCENE_CHROME_BORDER_COLOR,
  },
  ramp: SCENE_PAPER_RAMP,
  gizmo: { wire: SCENE_INK_COLOR, handle: SCENE_HOVER_TINT_COLOR },
};

/** The dark canvas: deep ink, a step darker than the chrome's cards (#23221d). */
export const SCENE_DARK_BACKGROUND_COLOR = "#1a1915";
/** The paper tone that is the foreground on the dark canvas. */
export const SCENE_DARK_INK_COLOR = "#f2efe8";
/** The signal, lifted a little so it keeps its weight on ink (the DOM's dark `--ring`). */
export const SCENE_DARK_SIGNAL_COLOR = "#eb5a3c";

const DARK_SCENE_THEME: SceneTheme = {
  name: "dark",
  background: SCENE_DARK_BACKGROUND_COLOR,
  ink: SCENE_DARK_INK_COLOR,
  signal: SCENE_DARK_SIGNAL_COLOR,
  inkText: SCENE_INK_COLOR,
  hoverTint: "#b9b4a7",
  node: {
    color: {
      chromaBoost: 1.6,
      maxChroma: 0.13,
      minLightness: 0.72,
      maxLightness: 0.84,
      tintColor: SCENE_DARK_INK_COLOR,
      tintAmount: 0,
    },
    rim: {
      shade: 1,
      tone: "#fffefa",
      toneAmount: 0.45,
      hoverTone: "#fffefa",
      hoverToneAmount: 0.85,
      width: 0.4,
      hoverWidth: 0.58,
      selectedWidth: 0.8,
    },
    emphasisTone: "#fffefa",
    emphasisAmount: 0.12,
    dimPresence: 0.45,
  },
  edge: {
    rest: SCENE_DARK_INK_COLOR,
    restOpacity: 0.16,
    highlight: SCENE_DARK_INK_COLOR,
    selection: SCENE_DARK_SIGNAL_COLOR,
  },
  chrome: { muted: "#34322b", border: "#57544b" },
  label: {
    text: "#ece8de",
    textSecondary: "#b9b4a7",
    background: "#23221d",
    descriptionBackground: "#2c2b25",
    border: "#6b675d",
  },
  ramp: {
    950: "#201f1b",
    900: "#23221d",
    800: "#2c2b25",
    700: "#3a3831",
    600: "#45423a",
    500: "#6b675d",
    400: "#8b877c",
  },
  gizmo: { wire: SCENE_DARK_INK_COLOR, handle: "#b9b4a7" },
};

/** Both scene themes. Read the active one with `useSceneTheme()`. */
export const SCENE_THEMES: Readonly<Record<SceneThemeName, SceneTheme>> = {
  light: LIGHT_SCENE_THEME,
  dark: DARK_SCENE_THEME,
};
