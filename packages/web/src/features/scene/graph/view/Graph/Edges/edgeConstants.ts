import {
  SCENE_EDGE_REST_COLOR,
  SCENE_EDGE_REST_OPACITY,
  SCENE_HIGHLIGHT_COLOR,
  SCENE_SELECTION_COLOR,
  type SceneTheme,
} from "@/features/scene/canvas/sceneTheme";
import type { EdgeStyle, EdgeVisualState } from "@/shared/types/visualState";

export const EdgeState = {
  HIDDEN: "hidden",
  DEFAULT: "default",
  PREVIEWED: "previewed",
  HOVERED: "hovered",
  ACTIVE: "active",
  DIMMED: "dimmed",
  PATH: "path",
} as const satisfies Record<string, EdgeVisualState>;

export type EdgeState = EdgeVisualState;

export const EDGE_VISUAL_STATES = [
  EdgeState.HIDDEN,
  EdgeState.DEFAULT,
  EdgeState.PREVIEWED,
  EdgeState.HOVERED,
  EdgeState.ACTIVE,
  EdgeState.DIMMED,
  EdgeState.PATH,
] as const satisfies readonly EdgeVisualState[];

const EDGE_SHADER_STATE_INDEX: Record<EdgeVisualState, number> = {
  hidden: 0,
  default: 1,
  previewed: 2,
  hovered: 3,
  active: 4,
  dimmed: 5,
  path: 6,
};

export const STATE_COUNT = EDGE_VISUAL_STATES.length;

// Single source of truth for the edge cross-fade duration (seconds); drives both the shader uniform and the frame loop's keep-alive.
export const EDGE_TRANSITION_DURATION_SECONDS = 0.3;

export const edgeStateToShaderIndex = (state: EdgeVisualState): number =>
  EDGE_SHADER_STATE_INDEX[state];

/** World-unit width of a link at rest: thin, as in the prototype, against the small node dots. */
export const EDGE_REST_WIDTH = 0.7;

/**
 * Paper and ink (#128): links are thin, low-contrast ink; emphasis is more ink
 * and more width; selection takes the one signal colour. Nothing glows
 * (emissive 0): brightening a line on paper only fades it into the page.
 */
export const DEFAULT_EDGE_STYLES: Record<
  EdgeVisualState,
  Omit<EdgeStyle, "state"> & { pulse?: boolean }
> = {
  [EdgeState.HIDDEN]: {
    color: "#000000",
    width: 1,
    opacity: 0.01,
    emissive: 0,
    pulse: false,
  },
  // At rest: ink at the prototype's link opacity.
  [EdgeState.DEFAULT]: {
    color: SCENE_EDGE_REST_COLOR,
    width: EDGE_REST_WIDTH,
    opacity: SCENE_EDGE_REST_OPACITY,
    emissive: 0,
    pulse: false,
  },
  // Highlight (query payload / hover preview / the walk's pick): the signal colour, wider, pulsing,
  // so the pulse from source to target reads (it mixes toward white, which ink on the dark canvas
  // already is; ticket semantra/obsidian-demo/153). Thinner and fainter than a selected link.
  [EdgeState.PREVIEWED]: {
    color: SCENE_SELECTION_COLOR,
    width: 1.6,
    opacity: 0.8,
    emissive: 0,
    pulse: true,
  },
  // Hover: solid ink, pulsing from source to target so a link shows which way it runs.
  [EdgeState.HOVERED]: {
    color: SCENE_HIGHLIGHT_COLOR,
    width: 1.4,
    opacity: 0.9,
    emissive: 0,
    pulse: true,
  },
  // Selection: the signal.
  [EdgeState.ACTIVE]: {
    color: SCENE_SELECTION_COLOR,
    width: 2,
    opacity: 1,
    emissive: 0,
    pulse: true,
  },
  // A path (#152): the strongest mark in the Scene, the signal colour, thick and steady, so a
  // route reads over the Grouping's territory colours. Selection pulses thinner. Two paths shown
  // at once both draw in this one signal colour (#236). The look does not scale it, see
  // `ROUTE_FLOOR_PX` below.
  [EdgeState.PATH]: {
    color: SCENE_SELECTION_COLOR,
    width: 3.2,
    opacity: 1,
    emissive: 0,
    pulse: false,
  },
  // Suppressed variant of "edges at rest": the same ink, nearly gone.
  [EdgeState.DIMMED]: {
    color: SCENE_EDGE_REST_COLOR,
    width: EDGE_REST_WIDTH,
    opacity: 0.04,
    emissive: 0,
    pulse: false,
  },
};

/**
 * How a route reads (#236), the same in every visual style. Tune here: each is one number.
 *
 * `ROUTE_FLOOR_PX`: a path link's signal core never draws narrower than this on screen, in CSS
 * pixels, however far back the camera stands (the dots' floor, `screenRadiusFloor.ts`, for links).
 * `ROUTE_OUTLINE_PX`: outside that core, a band this wide on each side in the scene's paper
 * colour, so a route stays one clean line over territories and the links it crosses.
 */
export const ROUTE_FLOOR_PX = 3;
export const ROUTE_OUTLINE_PX = 1;

/**
 * While a path is shown (#237), a link off its route keeps this share of its rest look (the link
 * focus factor, #235; the owner's default), where a dimmed link otherwise nearly disappears. The
 * route itself keeps its full signal colour.
 */
export const PATH_FOCUS_LINK_FADE = 0.25;

/**
 * The colour and opacity each state takes on a scene theme (#131). On paper
 * these are exactly `DEFAULT_EDGE_STYLES`; on the dark canvas links are light
 * marks of the paper tone and selection is the lifted signal. Width and pulse
 * are the same in both themes.
 */
const edgeThemeLook = (theme: SceneTheme): Record<EdgeVisualState, { color: string; opacity: number }> => ({
  [EdgeState.HIDDEN]: { color: DEFAULT_EDGE_STYLES.hidden.color, opacity: DEFAULT_EDGE_STYLES.hidden.opacity },
  [EdgeState.DEFAULT]: { color: theme.edge.rest, opacity: theme.edge.restOpacity },
  [EdgeState.PREVIEWED]: { color: theme.edge.selection, opacity: DEFAULT_EDGE_STYLES.previewed.opacity },
  [EdgeState.HOVERED]: { color: theme.edge.highlight, opacity: DEFAULT_EDGE_STYLES.hovered.opacity },
  [EdgeState.ACTIVE]: { color: theme.edge.selection, opacity: DEFAULT_EDGE_STYLES.active.opacity },
  [EdgeState.DIMMED]: { color: theme.edge.rest, opacity: DEFAULT_EDGE_STYLES.dimmed.opacity },
  [EdgeState.PATH]: { color: theme.edge.selection, opacity: DEFAULT_EDGE_STYLES.path.opacity },
});

/**
 * An edge state's style on a scene theme. Saved styles store the paper
 * defaults' colours, so a colour or opacity still at its paper default takes
 * the theme's; one the viewer changed is kept as they chose it.
 */
export const themedEdgeStyle = <T extends { color: string; opacity: number }>(
  state: EdgeVisualState,
  style: T,
  theme: SceneTheme,
): T => {
  const paper = DEFAULT_EDGE_STYLES[state];
  const look = edgeThemeLook(theme)[state];
  return {
    ...style,
    color: style.color.toLowerCase() === paper.color.toLowerCase() ? look.color : style.color,
    opacity: style.opacity === paper.opacity ? look.opacity : style.opacity,
  };
};
