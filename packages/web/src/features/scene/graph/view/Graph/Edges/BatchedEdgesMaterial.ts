import {
  Color,
  DataTexture,
  DoubleSide,
  FloatType,
  type InstancedMesh,
  NearestFilter,
  RGBAFormat,
  ShaderMaterial,
} from "three";

import {
  DEFAULT_EDGE_STYLES,
  EDGE_TRANSITION_DURATION_SECONDS,
  EDGE_VISUAL_STATES,
  edgeStateToShaderIndex,
  PATH_FOCUS_LINK_FADE,
  ROUTE_FLOOR_PX,
  ROUTE_OUTLINE_PX,
  STATE_COUNT,
  themedEdgeStyle,
} from "./edgeConstants";
import { EDGE_CURVE_GLSL, LINK_BUNDLING } from "./edgeCurve";
import { GROUP_TABLE_ROWS, GROUP_TABLE_WIDTH, groupTableData } from "./edgeGroups";
import { ROUTE_RIBBON_GLSL } from "./routeRibbon";

import { SCENE_THEMES, type SceneTheme } from "@/features/scene/canvas/sceneTheme";
import {
  DEFAULT_SCENE_LOOK,
  lookedEdgeStyle,
  RELATION_SLOTS,
  relationLookOf,
  relationSlotsOf,
  type SceneLook,
} from "@/features/scene/graph/style/sceneLook";
import type { EdgeVisualState } from "@/shared/types/visualState";

/**
 * Every link state's uniforms: the state's own style (`DEFAULT_EDGE_STYLES`), on the scene theme,
 * then scaled by the Scene look (`sceneLook.ts`).
 */
const buildStateUniforms = (
  look: SceneLook = DEFAULT_SCENE_LOOK,
  theme: SceneTheme = SCENE_THEMES.light,
) => {
  const widths = new Float32Array(STATE_COUNT);
  const colors = new Float32Array(STATE_COUNT * 3);
  const opacities = new Float32Array(STATE_COUNT);
  const pulseFlags = new Float32Array(STATE_COUNT);
  const emissives = new Float32Array(STATE_COUNT);

  widths.fill(0);
  colors.fill(0);
  opacities.fill(0);
  pulseFlags.fill(0);
  emissives.fill(0);

  const setValues = (
    state: EdgeVisualState,
    colorHex: string,
    width: number,
    opacity: number,
    pulse: boolean,
    emissive: number,
  ) => {
    const c = new Color(colorHex);
    const stateIndex = edgeStateToShaderIndex(state);

    widths[stateIndex] = width;

    colors[stateIndex * 3] = c.r;
    colors[stateIndex * 3 + 1] = c.g;
    colors[stateIndex * 3 + 2] = c.b;

    opacities[stateIndex] = opacity;

    pulseFlags[stateIndex] = pulse ? 1.0 : 0.0;
    emissives[stateIndex] = emissive;
  };

  EDGE_VISUAL_STATES.forEach((state) => {
    const style = lookedEdgeStyle(state, themedEdgeStyle(state, DEFAULT_EDGE_STYLES[state], theme), look);
    setValues(
      state,
      style.color,
      style.width,
      style.opacity,
      style.pulse || false,
      style.emissive ?? 0,
    );
  });

  return { widths, colors, opacities, pulseFlags, emissives };
};

const copyUniformArrays = (
  target: ReturnType<typeof buildStateUniforms>,
  source: ReturnType<typeof buildStateUniforms>,
) => {
  target.widths.set(source.widths);
  target.colors.set(source.colors);
  target.opacities.set(source.opacities);
  target.pulseFlags.set(source.pulseFlags);
  target.emissives.set(source.emissives);
};

/**
 * The relations' own looks (`SceneLook.link.relations`), as the shader's tables by slot
 * (`relationSlotsOf`): `relationColors` (linear, used at rest and dimmed when `relationLooks.z`
 * is 1) and `relationLooks` (width and opacity factors, has-a-colour). Slot 0 changes nothing.
 */
const buildRelationUniforms = (look: SceneLook) => {
  const colors = new Float32Array(RELATION_SLOTS * 3);
  const looks = new Float32Array(RELATION_SLOTS * 4);
  for (let slot = 0; slot < RELATION_SLOTS; slot += 1) {
    looks[slot * 4] = 1;
    looks[slot * 4 + 1] = 1;
  }
  for (const [relation, slot] of relationSlotsOf(look)) {
    const own = relationLookOf(look, relation)!;
    looks[slot * 4] = own.width ?? 1;
    looks[slot * 4 + 1] = own.opacity ?? 1;
    if (own.color) {
      const color = new Color(own.color);
      colors.set([color.r, color.g, color.b], slot * 3);
      looks[slot * 4 + 2] = 1;
    }
  }
  return { colors, looks };
};

/**
 * How a link at rest blends: the colour at each end running along the link (the Group's when the
 * Scene has Groups, `edgeGroups.ts`, else the node's), thinned by how crowded its lane is (the
 * links sharing its pair of Groups, or with no Groups the links at its busier end): past
 * `GROUP_LANE_FREE` a lane's links share the opacity one link would have, by the square root, down
 * to `GROUP_LANE_FLOOR`; a link between two Groups recedes by `GROUP_CROSS_FACTOR`.
 */
const GROUP_TINT = 0.9;
const GROUP_LANE_FREE = 24;
const GROUP_LANE_FLOOR = 0.25;
const GROUP_CROSS_FACTOR = 0.85;
/**
 * With a focus (something previewed, or a Group pointed at) a link at rest drops to `FOCUS_DIM`
 * of its look, but a link of a focused Group lifts by `FOCUS_BOOST`, to at least `FOCUS_LIFT_MIN`; a dimmed link, in a blended
 * Scene, goes a further `DIM_EXTRA` down, since the blend already left it faint; and a previewed
 * or hovered link keeps `PREVIEW_TINT` of its ends' colours under its signal.
 */
const FOCUS_DIM = 0.4;
const FOCUS_BOOST = 4.0;
const FOCUS_LIFT_MIN = 0.3;
const DIM_EXTRA = 0.4;
const PREVIEW_TINT = 0.4;

const createGroupTable = () => {
  const texture = new DataTexture(groupTableData([]), GROUP_TABLE_WIDTH, GROUP_TABLE_ROWS, RGBAFormat, FloatType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
};

/** A number as a GLSL float literal: `4` would read as an int, which a float constant will not take. */
const glslFloat = (value: number): string => (Number.isInteger(value) ? `${value}.0` : String(value));

const createColorTexture = (size: number) => {
  const texture = new DataTexture(new Float32Array(size * size * 4), size, size, RGBAFormat, FloatType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
};

export class BatchedEdgesMaterial extends ShaderMaterial {
  /** The look last given, so a theme switch can rebuild from it. */
  private look: SceneLook = DEFAULT_SCENE_LOOK;
  /** Each relation with a look of its own, to its slot in the shader's tables. */
  private slots: ReadonlyMap<string, number> = relationSlotsOf(DEFAULT_SCENE_LOOK);
  private sceneTheme: SceneTheme = SCENE_THEMES.light;
  private hasGroups = false;
  private groupColors: readonly string[] = [];
  private focusRegions: ReadonlySet<number> | null = null;
  private centroids: Float32Array | null = null;
  /** The mesh colours the node-colour texture last copied, to copy again only on a change. */
  private colorSource: unknown = null;
  private colorVersion = -1;

  constructor() {
    const { widths, colors, opacities, pulseFlags, emissives } =
      buildStateUniforms();
    const relations = buildRelationUniforms(DEFAULT_SCENE_LOOK);

    super({
      uniforms: {
        nodePositionTexture: { value: null },
        nodeTextureSize: { value: 1 },
        time: { value: 0 },
        // Monotonic seconds (NOT wrapped) driving the state cross-fade.
        animTime: { value: 0 },
        // Single source of truth in edgeConstants; tune there.
        transitionDuration: { value: EDGE_TRANSITION_DURATION_SECONDS },

        // Data-driven style arrays indexed by state
        widths: { value: widths },
        colors: { value: colors },
        opacities: { value: opacities },
        pulseFlags: { value: pulseFlags },
        emissives: { value: emissives },

        // Each relation's own look, by its slot (the `relationSlot` attribute)
        relationColors: { value: relations.colors },
        relationLooks: { value: relations.looks },

        // The Outline Grouping's colours, by Group (`edgeGroups.ts`); 0 when links are not Group-aware
        groupTable: { value: createGroupTable() },
        groupedLinks: { value: 0 },
        // 1 while something is focused (previewed, or a Group pointed at); 1 more when it is a Group
        focusDim: { value: 0 },
        groupFocus: { value: 0 },
        // 1 while a path is shown (#237): a dimmed link is one off its route, at the rest look times
        // PATH_FOCUS_LINK_FADE
        pathFocus: { value: 0 },
        // How tightly links between Groups bundle through the Groups' centres
        bundling: { value: LINK_BUNDLING },
        // Without Groups a link takes its nodes' colours, by slot (`syncNodeColors`)
        nodeColors: { value: createColorTexture(1) },
        nodeColorSize: { value: 1 },

        // A route's floor and paper band on screen (#236), in device pixels (`setViewport`). A
        // height of 0 leaves a route at its world width with no band.
        viewportHeight: { value: 0 },
        routeFloorPx: { value: ROUTE_FLOOR_PX },
        routeOutlinePx: { value: ROUTE_OUTLINE_PX },
        // The scene's paper (linear), which a route's outer band is drawn in (`applySceneTheme`)
        routePaper: { value: new Color(SCENE_THEMES.light.background) },
      },
      vertexShader: /* glsl */ `
                attribute float state;
                attribute float prevState;
                attribute float transitionStart;
                attribute float curvature;
                attribute float startIndex;
                attribute float endIndex;
                attribute float relationSlot;
                attribute float srcGroup;
                attribute float dstGroup;
                attribute float bundleWeight;
                attribute float widthBoost;
                attribute float hubFade;

                varying float vSrcGroup;
                varying float vDstGroup;
                varying float vBundleWeight;
                varying float vHubFade;
                varying vec4 vSrcNodeColor;
                varying vec4 vDstNodeColor;
                varying float vState;
                varying float vRelationSlot;
                varying float vPrevState;
                varying float vBlend;
                varying vec2 vUv;
                varying float vSourceOpacity;
                varying float vTargetOpacity;
                varying float vRouteOutline;

                uniform sampler2D nodePositionTexture;
                uniform float nodeTextureSize;
                uniform sampler2D nodeColors;
                uniform float nodeColorSize;
                uniform float animTime;
                uniform float transitionDuration;

                // State constants
                const int STATE_HIDDEN = 0;
                const int STATE_DEFAULT = 1;
                const int STATE_PREVIEWED = 2;
                const int STATE_HOVERED = 3;
                const int STATE_ACTIVE = 4;
                const int STATE_DIMMED = 5;
                const int STATE_PATH = ${edgeStateToShaderIndex("path")};
                const int STATE_COUNT = ${STATE_COUNT};

                // Uniform arrays for data-driven styling
                uniform float widths[STATE_COUNT];
                const int RELATION_SLOTS = ${RELATION_SLOTS};
                uniform vec4 relationLooks[RELATION_SLOTS];

                uniform float viewportHeight;
                uniform float routeFloorPx;
                uniform float routeOutlinePx;

                ${ROUTE_RIBBON_GLSL}

                // 1 for a route, which keeps its own width whatever the relation's look (#236).
                float isRoute(int st) {
                    return st == STATE_PATH ? 1.0 : 0.0;
                }

                // A state's width for this link: a relation's look scales every state but a route.
                float stateWidth(int st, float relationWidth) {
                    return st == STATE_PATH ? widths[st] : widths[st] * relationWidth;
                }

                // DEFAULT edges on a faded node render as DIMMED. Applied to both
                // ends of a cross-fade so the blend stays consistent.
                int effectiveState(int st, float nodeOpacity) {
                    if (st == STATE_DEFAULT && nodeOpacity < 0.99) return STATE_DIMMED;
                    return st;
                }

                ${EDGE_CURVE_GLSL}

                uniform float bundling;
                uniform float groupedLinks;

                // 1 for a link at rest, which bundles; hover, selection, a preview and a path draw straight.
                float bundlesAt(int st) {
                    return (st == STATE_DEFAULT || st == STATE_DIMMED) ? 1.0 : 0.0;
                }

                vec2 indexToUV(float indexValue) {
                    float size = nodeTextureSize;
                    float y = floor(indexValue / size);
                    float x = mod(indexValue, size);
                    return vec2((x + 0.5) / size, (y + 0.5) / size);
                }

                vec4 fetchNodeData(float indexValue) {
                    vec2 uv = indexToUV(indexValue);
                    return texture2D(nodePositionTexture, uv);
                }

                vec4 fetchNodeColor(float indexValue) {
                    float y = floor(indexValue / nodeColorSize);
                    float x = mod(indexValue, nodeColorSize);
                    return texture2D(nodeColors, vec2((x + 0.5) / nodeColorSize, (y + 0.5) / nodeColorSize));
                }

                void main() {
                    vState = state;
                    vPrevState = prevState;
                    vRelationSlot = relationSlot;
                    vSrcGroup = srcGroup;
                    vDstGroup = dstGroup;
                    vBundleWeight = bundleWeight;
                    vHubFade = hubFade;
                    vSrcNodeColor = fetchNodeColor(startIndex);
                    vDstNodeColor = fetchNodeColor(endIndex);
                    vBlend = transitionDuration > 0.0
                        ? clamp((animTime - transitionStart) / transitionDuration, 0.0, 1.0)
                        : 1.0;
                    vUv = position.xy;

                    float t = position.x;
                    float localWidth = position.y;

                    vec4 startData = fetchNodeData(startIndex);
                    vec4 endData = fetchNodeData(endIndex);

                    vec3 startPosition = startData.xyz;
                    vec3 endPosition = endData.xyz;

                    vSourceOpacity = startData.w;
                    vTargetOpacity = endData.w;

                    float nodeOpacity = min(vSourceOpacity, vTargetOpacity);

                    // Data-driven width, cross-faded between previous and current state.
                    int sCur = effectiveState(int(state), nodeOpacity);
                    int sPrev = effectiveState(int(prevState), nodeOpacity);
                    // A fold link draws wider for the connections it stands for (widthBoost, 0 for any other link).
                    float relationWidth = relationLooks[int(relationSlot + 0.5)].x * (1.0 + widthBoost);
                    float currentWidth = mix(stateWidth(sPrev, relationWidth), stateWidth(sCur, relationWidth), vBlend);

                    // The strength cross-fades with the state, so a link straightens as it is hovered.
                    float strength = bundling * groupedLinks * mix(bundlesAt(sPrev), bundlesAt(sCur), vBlend);
                    vec3 c1;
                    vec3 c2;
                    linkControlPoints(startPosition, endPosition, curvature, srcGroup, dstGroup, strength, c1, c2);
                    vec3 curvePos = cubicPoint(startPosition, c1, c2, endPosition, t);
                    vec3 rawTangent = cubicTangent(startPosition, c1, c2, endPosition, t);
                    if (dot(rawTangent, rawTangent) < 1e-12) rawTangent = endPosition - startPosition;
                    vec3 tangent = normalize(rawTangent);

                    vec4 viewPos = modelViewMatrix * vec4(curvePos, 1.0);
                    vec3 viewTangent = normalize((modelViewMatrix * vec4(tangent, 0.0)).xyz);
                    vec3 viewDir = normalize(-viewPos.xyz);
                    vec3 expansionDir = normalize(cross(viewTangent, viewDir));
                    if (length(expansionDir) < 0.001) {
                        expansionDir = normalize(cross(viewTangent, vec3(0.0, 1.0, 0.0)));
                    }

                    // A route never draws its core narrower than the floor on screen, and wears a paper band
                    // outside it, a pixel or so a side; both fade in and out with the state.
                    float routeAmount = mix(isRoute(sPrev), isRoute(sCur), vBlend);
                    float worldPerPx = routeWorldPerPixel(viewPos, viewportHeight);
                    float routeWidth = routeRibbonWidth(currentWidth, worldPerPx, routeFloorPx, routeOutlinePx);
                    float drawnWidth = mix(currentWidth, routeWidth, routeAmount);
                    // The band's share of the ribbon's width, on each side (vUv.y runs -0.5 to 0.5 across it).
                    vRouteOutline = drawnWidth > 0.0 ? routeAmount * routeOutlinePx * worldPerPx / drawnWidth : 0.0;

                    vec3 finalView = viewPos.xyz + expansionDir * (localWidth * drawnWidth);
                    gl_Position = projectionMatrix * vec4(finalView, 1.0);
                }
            `,
      fragmentShader: /* glsl */ `
                varying float vState;
                varying float vPrevState;
                varying float vRelationSlot;
                varying float vBlend;
                varying vec2 vUv;
                varying float vSourceOpacity;
                varying float vTargetOpacity;
                varying float vSrcGroup;
                varying float vDstGroup;
                varying float vBundleWeight;
                varying float vHubFade;
                varying vec4 vSrcNodeColor;
                varying vec4 vDstNodeColor;
                varying float vRouteOutline;

                uniform float time;
                uniform vec3 routePaper;
                uniform sampler2D groupTable;
                uniform float groupedLinks;
                uniform float focusDim;
                uniform float groupFocus;
                uniform float pathFocus;

                const float GROUP_TABLE_WIDTH = ${GROUP_TABLE_WIDTH}.0;
                const float GROUP_TABLE_ROWS = ${GROUP_TABLE_ROWS}.0;
                const float FOCUS_DIM = ${glslFloat(FOCUS_DIM)};
                const float FOCUS_BOOST = ${glslFloat(FOCUS_BOOST)};
                const float FOCUS_LIFT_MIN = ${glslFloat(FOCUS_LIFT_MIN)};
                const float DIM_EXTRA = ${glslFloat(DIM_EXTRA)};
                const float PATH_FOCUS_LINK_FADE = ${glslFloat(PATH_FOCUS_LINK_FADE)};
                const float PREVIEW_TINT = ${glslFloat(PREVIEW_TINT)};
                const float GROUP_TINT = ${glslFloat(GROUP_TINT)};
                const float GROUP_LANE_FREE = ${glslFloat(GROUP_LANE_FREE)};
                const float GROUP_LANE_FLOOR = ${glslFloat(GROUP_LANE_FLOOR)};
                const float GROUP_CROSS_FACTOR = ${glslFloat(GROUP_CROSS_FACTOR)};

                // State constants
                const int STATE_HIDDEN = 0;
                const int STATE_DEFAULT = 1;
                const int STATE_PREVIEWED = 2;
                const int STATE_HOVERED = 3;
                const int STATE_ACTIVE = 4;
                const int STATE_DIMMED = 5;
                const int STATE_PATH = ${edgeStateToShaderIndex("path")};
                const int STATE_COUNT = ${STATE_COUNT};

                // Uniform arrays for data-driven styling
                uniform vec3 colors[STATE_COUNT];
                uniform float opacities[STATE_COUNT];
                uniform float pulseFlags[STATE_COUNT];
                uniform float emissives[STATE_COUNT];
                const int RELATION_SLOTS = ${RELATION_SLOTS};
                uniform vec3 relationColors[RELATION_SLOTS];
                uniform vec4 relationLooks[RELATION_SLOTS];

                int effectiveState(int st, float nodeOpacity) {
                    if (st == STATE_DEFAULT && nodeOpacity < 0.99) return STATE_DIMMED;
                    return st;
                }

                // A state's colour for this link: its relation's own at rest and dimmed, when it
                // has one; hover, selection, a preview and a path keep their signal.
                vec3 stateColor(int st, int slot) {
                    vec4 own = relationLooks[slot];
                    if (own.z > 0.5 && (st == STATE_DEFAULT || st == STATE_DIMMED)) return relationColors[slot];
                    return colors[st];
                }

                // A state's opacity for this link: a relation's look scales every state but a route.
                // While a path is shown, a dimmed link is off its route and keeps a share of its rest look.
                float stateOpacity(int st, float relationOpacity) {
                    if (st == STATE_PATH) return opacities[st];
                    if (st == STATE_DIMMED && pathFocus > 0.5) return opacities[STATE_DEFAULT] * relationOpacity * PATH_FOCUS_LINK_FADE;
                    return opacities[st] * relationOpacity;
                }

                // The colour of a Group in the table, alpha 0 for none (or one with no colour).
                vec4 groupColor(float group) {
                    if (group < 0.5) return vec4(0.0);
                    return texture2D(groupTable, vec2((group - 0.5) / GROUP_TABLE_WIDTH, 0.5 / GROUP_TABLE_ROWS));
                }

                // 1 when a Group is pointed at (the table's second row).
                float groupFocusFlag(float group) {
                    if (group < 0.5) return 0.0;
                    return texture2D(groupTable, vec2((group - 0.5) / GROUP_TABLE_WIDTH, 1.5 / GROUP_TABLE_ROWS)).r;
                }

                // The colour a link runs in from one end to the other: its Groups' when the Scene has
                // them, else its nodes'. An end with none takes the other's. Alpha 0: neither has
                // one, so the rest colour stands.
                vec4 linkBlendColor() {
                    vec4 a = vSrcNodeColor;
                    vec4 b = vDstNodeColor;
                    if (groupedLinks > 0.5) {
                        a = groupColor(vSrcGroup);
                        b = groupColor(vDstGroup);
                    }
                    if (a.a < 0.5) a = b;
                    if (b.a < 0.5) b = a;
                    if (a.a < 0.5) return vec4(0.0);
                    return vec4(mix(a.rgb, b.rgb, vUv.x), 1.0);
                }

                // The pulse: comets running from source to target (vUv.x 0 to 1), each a sharp head
                // with a tail fading behind it. Between heads the link sinks toward the canvas and the
                // head lifts away from it, so the pulse reads on any link colour, in either theme.
                const float PULSE_SPEED = 0.6;
                const float PULSE_TAIL = 0.45;
                const float PULSE_COUNT = 3.0;
                const float PULSE_BODY_SINK = 0.5;
                const float PULSE_HEAD_LIFT = 0.65;

                float pulseMask(float coord) {
                    float wrapped = fract(coord * PULSE_COUNT - time * PULSE_SPEED);
                    // 1 at the head (just before the wrap), easing to 0 a tail's length behind it
                    float tail = smoothstep(1.0 - PULSE_TAIL, 1.0, wrapped);
                    return tail * tail;
                }

                void main() {
                    // Apply endpoint node-based opacity projection
                    float nodeOpacity = min(vSourceOpacity, vTargetOpacity);
                    if (nodeOpacity < 0.001) discard;

                    int sCur = effectiveState(int(vState), nodeOpacity);
                    int sPrev = effectiveState(int(vPrevState), nodeOpacity);

                    // Once a fade INTO hidden completes, drop the fragment entirely.
                    // While fading (vBlend < 1) we keep rendering so opacity can ease out.
                    if (sCur == STATE_HIDDEN && vBlend >= 1.0) discard;

                    // Data-driven style lookups, cross-faded between prev and current.
                    int slot = int(vRelationSlot + 0.5);
                    vec3 color = mix(stateColor(sPrev, slot), stateColor(sCur, slot), vBlend);
                    float relationOpacity = relationLooks[slot].y;
                    float opacity = mix(stateOpacity(sPrev, relationOpacity), stateOpacity(sCur, relationOpacity), vBlend);
                    float emissive = mix(emissives[sPrev], emissives[sCur], vBlend);
                    float shouldPulse = pulseFlags[sCur];

                    // A previewed or hovered link keeps its ends' colours under the signal.
                    if (sCur == STATE_PREVIEWED || sCur == STATE_HOVERED) {
                        vec4 blended = linkBlendColor();
                        if (blended.a > 0.5) color = mix(color, blended.rgb, PREVIEW_TINT);
                    }

                    // The pulse, over the tint so the tint never washes it out; a route never pulses.
                    if (shouldPulse > 0.5 && sCur != STATE_PATH) {
                        float pulse = pulseMask(vUv.x);
                        // Away from the canvas: white on a dark canvas, black on paper.
                        float canvasLight = dot(routePaper, vec3(0.2126, 0.7152, 0.0722));
                        vec3 away = canvasLight > 0.5 ? vec3(0.0) : vec3(1.0);
                        vec3 body = mix(color, routePaper, PULSE_BODY_SINK);
                        vec3 head = mix(color, away, PULSE_HEAD_LIFT);
                        color = mix(body, head, pulse);
                        opacity = mix(opacity * 0.85, 1.0, pulse);
                    }

                    // At rest, a link wears its ends' colours and thins with its lane's crowd.
                    if (sCur == STATE_DEFAULT || sCur == STATE_DIMMED) {
                        vec4 blended = linkBlendColor();
                        if (blended.a > 0.5) color = mix(color, blended.rgb, GROUP_TINT);
                        // A hub's links fade with their number (hubFade.ts); with Groups, the lane's crowd thins them too.
                        opacity *= vHubFade;
                        if (groupedLinks > 0.5) {
                            float lane = clamp(sqrt(GROUP_LANE_FREE / max(vBundleWeight, 1.0)), GROUP_LANE_FLOOR, 1.0);
                            if (abs(vSrcGroup - vDstGroup) > 0.5) lane *= GROUP_CROSS_FACTOR;
                            opacity *= lane;
                        }
                        if (sCur == STATE_DIMMED && pathFocus < 0.5) opacity *= DIM_EXTRA;
                    }

                    // With a focus, the rest drops back and a pointed Group's links lift.
                    if (focusDim > 0.5 && (sCur == STATE_DEFAULT || sCur == STATE_DIMMED)) {
                        float inFocus = groupFocus > 0.5 ? max(groupFocusFlag(vSrcGroup), groupFocusFlag(vDstGroup)) : 0.0;
                        opacity = inFocus > 0.5
                            ? clamp(opacity * FOCUS_BOOST, FOCUS_LIFT_MIN, 0.85)
                            : opacity * FOCUS_DIM;
                    }

                    color += color * emissive;

                    // Scale opacity if not dimmed, highlighted or a route to respect fading
                    if (sCur != STATE_DIMMED && sCur != STATE_HOVERED && sCur != STATE_ACTIVE && sCur != STATE_PREVIEWED && sCur != STATE_PATH) {
                        opacity *= nodeOpacity;
                    }

                    // A route's outer band is paper, so it reads as one clean line over whatever it crosses.
                    if (vRouteOutline > 0.0 && 0.5 - abs(vUv.y) < vRouteOutline) color = routePaper;

                    // Early discard if nodeOpacity hides it
                    if (opacity < 0.001) discard;

                    // A relation's look can scale opacity past 1 (the fold links' does): the link stays opaque, no more.
                    opacity = min(opacity, 1.0);
                    gl_FragColor = vec4(color, opacity);
                    // Colours are linear (three.Color); write them in the output colour
                    // space like the built-in materials do (no post pass converts them).
                    #include <colorspace_fragment>
                }
            `,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
  }

  /** The Scene look: scales every state's width and opacity, and colours links at rest. */
  updateLook(look: SceneLook) {
    this.look = look;
    this.slots = relationSlotsOf(look);
    const relations = buildRelationUniforms(look);
    (this.uniforms.relationColors.value as Float32Array).set(relations.colors);
    (this.uniforms.relationLooks.value as Float32Array).set(relations.looks);
    this.writeStateUniforms();
  }

  /** The Outline Grouping's territory colours by region index (empty: no Groups). */
  setGroupColors(colors: readonly string[]) {
    this.groupColors = colors;
    this.writeGroupTable();
    this.hasGroups = colors.length > 0;
    this.syncGrouped();
  }

  /**
   * Something is focused: `dim` drops the links at rest back (a preview, from Blueprint, Filters,
   * a query row or the palette), and `regions` are Groups pointed at, whose links lift instead.
   */
  setFocus(dim: boolean, regions: ReadonlySet<number> | null) {
    this.focusRegions = regions;
    this.uniforms.focusDim.value = dim || (regions?.size ?? 0) > 0 ? 1 : 0;
    this.uniforms.groupFocus.value = (regions?.size ?? 0) > 0 ? 1 : 0;
    this.writeGroupTable();
  }

  /** A path is shown (#237): links off its route draw at their rest look times `PATH_FOCUS_LINK_FADE`. */
  setPathFocus(on: boolean) {
    this.uniforms.pathFocus.value = on ? 1 : 0;
  }

  /** The Groups' centres (`GroupCentroids.data`), which links between Groups bundle through. */
  setGroupCentroids(centroids: Float32Array) {
    this.centroids = centroids;
    const texture = this.uniforms.groupTable.value as DataTexture;
    (texture.image.data as Float32Array).set(centroids.subarray(0, GROUP_TABLE_WIDTH * 4), GROUP_TABLE_WIDTH * 2 * 4);
    texture.needsUpdate = true;
  }

  private writeGroupTable() {
    const texture = this.uniforms.groupTable.value as DataTexture;
    (texture.image.data as Float32Array).set(groupTableData(this.groupColors, this.focusRegions, this.centroids));
    texture.needsUpdate = true;
  }

  private syncGrouped() {
    this.uniforms.groupedLinks.value = this.hasGroups ? 1 : 0;
  }

  /**
   * Mirrors the node mesh's instance colours (linear, by pool slot) into the texture a link with no
   * Groups reads its ends' colours from, when they changed or the pool grew to `size`. A node whose
   * colour is black has none yet: its link takes the other end's.
   */
  syncNodeColors(mesh: InstancedMesh | null, size: number) {
    const attribute = mesh?.instanceColor;
    if (!attribute) return;
    let texture = this.uniforms.nodeColors.value as DataTexture;
    const resized = texture.image.width !== size;
    if (!resized && attribute === this.colorSource && attribute.version === this.colorVersion) return;
    if (resized) {
      texture.dispose();
      texture = createColorTexture(size);
      this.uniforms.nodeColors.value = texture;
      this.uniforms.nodeColorSize.value = size;
    }
    const data = texture.image.data as Float32Array;
    const source = attribute.array as Float32Array;
    const count = Math.min(attribute.count, size * size);
    for (let slot = 0; slot < count; slot += 1) {
      const r = source[slot * 3];
      const g = source[slot * 3 + 1];
      const b = source[slot * 3 + 2];
      data[slot * 4] = r;
      data[slot * 4 + 1] = g;
      data[slot * 4 + 2] = b;
      data[slot * 4 + 3] = r + g + b > 0 ? 1 : 0;
    }
    this.colorSource = attribute;
    this.colorVersion = attribute.version;
    texture.needsUpdate = true;
  }

  /** A link's slot in the relation tables: its relation's, or 0 for one with no look of its own. */
  relationSlot(relation: string | null | undefined): number {
    return relation ? (this.slots.get(relation) ?? 0) : 0;
  }

  /** Light or dark (#131): rebuild the state colours for this scene theme, in place. */
  applySceneTheme(theme: SceneTheme) {
    this.sceneTheme = theme;
    (this.uniforms.routePaper.value as Color).set(theme.background);
    this.writeStateUniforms();
  }

  /**
   * The canvas's height in CSS pixels and its pixel ratio, for a route's floor and paper band on
   * screen (#236), as the dots' floor has them (`InstancedNodesMaterial.setViewport`). Uniform
   * writes only, no recompile.
   */
  setViewport(heightCssPx: number, pixelRatio: number) {
    this.uniforms.viewportHeight.value = heightCssPx * pixelRatio;
    this.uniforms.routeFloorPx.value = ROUTE_FLOOR_PX * pixelRatio;
    this.uniforms.routeOutlinePx.value = ROUTE_OUTLINE_PX * pixelRatio;
  }

  private writeStateUniforms() {
    const nextUniforms = buildStateUniforms(this.look, this.sceneTheme);
    copyUniformArrays(
      {
        widths: this.uniforms.widths.value as Float32Array<ArrayBuffer>,
        colors: this.uniforms.colors.value as Float32Array<ArrayBuffer>,
        opacities: this.uniforms.opacities.value as Float32Array<ArrayBuffer>,
        pulseFlags: this.uniforms.pulseFlags.value as Float32Array<ArrayBuffer>,
        emissives: this.uniforms.emissives.value as Float32Array<ArrayBuffer>,
      },
      nextUniforms,
    );
    this.uniformsNeedUpdate = true;
  }
}
