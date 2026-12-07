import { Color } from "three";

import { TERRITORY_THEME_COLOR_GLSL } from "./territoryColors";
import {
  TERRITORY_CONTOUR_AT,
  TERRITORY_FADE_START,
  TERRITORY_FAMILY_LINE_WIDTH,
  TERRITORY_MARK,
  TERRITORY_THEME_LOOKS,
} from "./territoryLook";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import type { SceneThemeName } from "@/features/scene/canvas/sceneTheme";
import { subscribeSceneTheme } from "@/features/scene/canvas/useSceneTheme";

/**
 * GLSL for the territory field: a screen-space distance field built by jump
 * flooding (Rong & Tan 2006) over one-pixel node seeds.
 *
 * Every field texel stores its nearest seed as `vec4(seedPx.xy, group, reachPx)`
 * (reach 0 = empty). "Nearest" is distance over the seed's own projected reach,
 * so a near (large) node's territory is not eaten by a far (small) one and a
 * territory hugs its nodes at any zoom.
 */

const glslFloat = (value: number): string => (Number.isInteger(value) ? `${value}.0` : String(value));

/** Every uniform that changes with light and dark (#131), from `TERRITORY_THEME_LOOKS`. */
export interface TerritoryThemeUniforms {
  uFillAlpha: { value: number };
  uHoverFillBoost: { value: number };
  uHoverOthersDim: { value: number };
  uLineAlpha: { value: number };
  uLineHoverAlpha: { value: number };
  uContourAlpha: { value: number };
  uContourHoverAlpha: { value: number };
  uFamilyLineAlpha: { value: number };
  uInnerLineAlpha: { value: number };
  /** Boundaries and coastline, linear RGB (the palette texture is linear too). */
  uLineColor: { value: Color };
  uPaletteShift: { value: number };
  uPaletteLightnessBase: { value: number };
  uPaletteLightnessScale: { value: number };
  uPaletteChromaBoost: { value: number };
  uPaletteMaxChroma: { value: number };
}

/**
 * Write one theme's look into a set of territory uniforms, in place. `fillScale` is Visual
 * Style's territory opacity (`SceneLook.territories`): it scales the theme's fill, not its lines.
 */
export const writeTerritoryTheme = (
  uniforms: TerritoryThemeUniforms,
  themeName: SceneThemeName,
  fillScale = 1
): void => {
  const look = TERRITORY_THEME_LOOKS[themeName];
  uniforms.uFillAlpha.value = Math.min(1, look.fillAlpha * fillScale);
  uniforms.uHoverFillBoost.value = look.hoverFillBoost;
  uniforms.uHoverOthersDim.value = look.hoverOthersDim;
  uniforms.uLineAlpha.value = look.lineAlpha;
  uniforms.uLineHoverAlpha.value = look.lineHoverAlpha;
  uniforms.uContourAlpha.value = look.contourAlpha;
  uniforms.uContourHoverAlpha.value = look.contourHoverAlpha;
  uniforms.uFamilyLineAlpha.value = look.familyLineAlpha;
  uniforms.uInnerLineAlpha.value = look.innerLineAlpha;
  uniforms.uLineColor.value.set(look.lineColor);
  uniforms.uPaletteShift.value = look.palette ? 1 : 0;
  uniforms.uPaletteLightnessBase.value = look.palette?.lightnessBase ?? 0;
  uniforms.uPaletteLightnessScale.value = look.palette?.lightnessScale ?? 1;
  uniforms.uPaletteChromaBoost.value = look.palette?.chromaBoost ?? 1;
  uniforms.uPaletteMaxChroma.value = look.palette?.maxChroma ?? 1;
};

/** A fresh set of territory theme uniforms holding one theme's look. */
export const createTerritoryThemeUniforms = (themeName: SceneThemeName): TerritoryThemeUniforms => {
  const uniforms: TerritoryThemeUniforms = {
    uFillAlpha: { value: 0 },
    uHoverFillBoost: { value: 0 },
    uHoverOthersDim: { value: 0 },
    uLineAlpha: { value: 0 },
    uLineHoverAlpha: { value: 0 },
    uContourAlpha: { value: 0 },
    uContourHoverAlpha: { value: 0 },
    uFamilyLineAlpha: { value: 0 },
    uInnerLineAlpha: { value: 0 },
    uLineColor: { value: new Color() },
    uPaletteShift: { value: 0 },
    uPaletteLightnessBase: { value: 0 },
    uPaletteLightnessScale: { value: 1 },
    uPaletteChromaBoost: { value: 1 },
    uPaletteMaxChroma: { value: 1 },
  };
  writeTerritoryTheme(uniforms, themeName);
  return uniforms;
};

let sharedThemeUniforms: TerritoryThemeUniforms | null = null;
let sharedThemeName: SceneThemeName = "light";
let sharedFillScale = 1;

/**
 * The display material's theme uniforms: one shared set, kept on the active
 * scene theme (switched in place, then one frame is drawn). Spread into the
 * display material's `uniforms`; the objects are shared, so a switch reaches it.
 */
export const territoryThemeUniforms = (): TerritoryThemeUniforms => {
  if (!sharedThemeUniforms) {
    const uniforms = createTerritoryThemeUniforms("light");
    writeTerritoryTheme(uniforms, sharedThemeName, sharedFillScale);
    sharedThemeUniforms = uniforms;
    subscribeSceneTheme((theme) => {
      sharedThemeName = theme.name;
      writeTerritoryTheme(uniforms, sharedThemeName, sharedFillScale);
      renderQueue.requestFrame("scene-theme-territories");
    });
  }
  return sharedThemeUniforms;
};

/** The Groups tab menu's territory opacity, on the shared display uniforms; then one frame is drawn. */
export const setTerritoryFillScale = (scale: number): void => {
  if (scale === sharedFillScale) return;
  sharedFillScale = scale;
  if (!sharedThemeUniforms) return;
  writeTerritoryTheme(sharedThemeUniforms, sharedThemeName, sharedFillScale);
  renderQueue.requestFrame("territory-opacity");
};

/**
 * Seed splat, one point per node-pool slot. `position` carries (slot, group, kept)
 * instead of a position: the node's position is read from the pool's own GPU
 * position texture (x, y, z, opacity per slot), so nothing is re-uploaded. `kept` is 1 for a
 * member a fold hides behind its hub, which seeds although it is not drawn (`seedsTerritory`).
 */
export const SEED_VERTEX_SHADER = /* glsl */ `
uniform sampler2D uPositions;
uniform float uPoolSize;
uniform float uRadius;
uniform float uPxPerNdc;
uniform float uGuardScale;
uniform float uMaxReachPx;
uniform float uMinOpacity;
uniform vec2 uFieldSize;
varying vec4 vSeed;

void main() {
  float slot = position.x;
  float group = position.y;
  bool kept = position.z > 0.5;
  vec2 cell = vec2(mod(slot, uPoolSize), floor(slot / uPoolSize));
  vec4 node = texture2D(uPositions, (cell + 0.5) / uPoolSize);
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(node.xyz, 1.0);
  gl_PointSize = 1.0;
  if (group < 0.0 || (node.w < uMinOpacity && !kept) || clip.w <= 0.001) {
    // Outside the clip volume: the point is not drawn.
    vSeed = vec4(0.0);
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 ndc = clip.xy / clip.w * uGuardScale;
  float reach = min(uMaxReachPx, uRadius * projectionMatrix[1][1] / clip.w * uPxPerNdc);
  vSeed = vec4((ndc * 0.5 + 0.5) * uFieldSize, group, reach);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const SEED_FRAGMENT_SHADER = /* glsl */ `
varying vec4 vSeed;
void main() {
  gl_FragColor = vSeed;
}
`;

/** Full-screen pass vertex: the quad is already in clip space. */
export const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** One jump-flood pass: keep the nearest of the 3x3 seeds `uStep` texels apart. */
export const JFA_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uField;
uniform vec2 uFieldSize;
uniform float uStep;

void main() {
  vec2 here = gl_FragCoord.xy;
  vec4 best = vec4(0.0);
  float bestDistance = 1e20;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 at = here + vec2(float(x), float(y)) * uStep;
      if (at.x < 0.0 || at.y < 0.0 || at.x >= uFieldSize.x || at.y >= uFieldSize.y) continue;
      vec4 seed = texture2D(uField, at / uFieldSize);
      if (seed.w <= 0.0) continue;
      float d = length(here - seed.xy) / seed.w;
      if (d < bestDistance) {
        bestDistance = d;
        best = seed;
      }
    }
  }
  gl_FragColor = best;
}
`;

/**
 * The display quad, drawn in the main scene at the far plane (z = w) so it
 * sits behind every node and, with the lowest render order among transparent
 * objects, behind the edges too. Clip space, so it follows the camera exactly.
 */
export const DISPLAY_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

/**
 * The territory itself, per screen pixel:
 * - nearest seed among the 2x2 field texels around the pixel, measured from the
 *   pixel's own full-resolution position (so edges are exact, not field-pixel
 *   stairs);
 * - soft fill that fades out toward the reach;
 * - a thin line where two groups meet: the distance to the (reach-weighted)
 *   bisector, first order, anti-aliased with the screen-space derivative, and the
 *   two fills blended across it;
 * - a faint contour, the territory's coastline;
 * - lines in ink, fills as tints, on the paper canvas (#128); on the dark canvas (#131) light
 *   lines and a lifted palette (`territoryThemeColor`), with every alpha a uniform so the
 *   theme switches in place;
 * - for a nested Grouping (#124, `uNested`), a heavier, wider line between two families than
 *   between two regions of one family. The palette's alpha holds each region's family.
 * Hovering strengthens one region (`uHoverGroup`), a whole family (`uHoverFamily`) or the regions
 * a legend row points at (`uHoverMarked`, marked in the palette) and fades the others.
 */
export const DISPLAY_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uField;
uniform vec2 uFieldSize;
uniform float uGuardScale;
uniform sampler2D uPalette;
uniform float uPaletteSize;
uniform float uHoverGroup;
uniform float uHoverFamily;
uniform float uHoverMarked;
uniform float uHoverMix;
uniform float uLineWidthPx;
uniform float uOpacity;
uniform float uNested;
// Per theme (#131), from TERRITORY_THEME_LOOKS via territoryThemeUniforms().
uniform float uFillAlpha;
uniform float uHoverFillBoost;
uniform float uHoverOthersDim;
uniform float uLineAlpha;
uniform float uLineHoverAlpha;
uniform float uContourAlpha;
uniform float uContourHoverAlpha;
uniform float uFamilyLineAlpha;
uniform float uInnerLineAlpha;
// Boundaries and the coastline, linear RGB: ink on paper, paper on the dark canvas.
uniform vec3 uLineColor;
varying vec2 vUv;

const float FADE_START = ${glslFloat(TERRITORY_FADE_START)};
const float CONTOUR_AT = ${glslFloat(TERRITORY_CONTOUR_AT)};
const float FAMILY_LINE_WIDTH = ${glslFloat(TERRITORY_FAMILY_LINE_WIDTH)};
// The palette's alpha is the region's family, plus MARK when a legend row points at it.
const float MARK = ${glslFloat(TERRITORY_MARK)};

${TERRITORY_THEME_COLOR_GLSL}

vec4 paletteAt(float group) {
  vec2 cell = vec2(mod(group, uPaletteSize), floor(group / uPaletteSize));
  return texture2D(uPalette, (cell + 0.5) / uPaletteSize);
}

vec3 groupColor(float group) {
  return territoryThemeColor(paletteAt(group).rgb);
}

float groupFamily(float group) {
  return mod(paletteAt(group).a, MARK);
}

float isMarked(float group) {
  return paletteAt(group).a >= MARK - 0.5 ? 1.0 : 0.0;
}

float isHovered(float group) {
  if (uHoverGroup >= 0.0 && abs(group - uHoverGroup) < 0.5) return 1.0;
  if (uHoverFamily >= 0.0 && abs(groupFamily(group) - uHoverFamily) < 0.5) return 1.0;
  if (uHoverMarked > 0.5 && isMarked(group) > 0.5) return 1.0;
  return 0.0;
}

float hoverActive() {
  return (uHoverGroup >= 0.0 || uHoverFamily >= 0.0 || uHoverMarked > 0.5) ? uHoverMix : 0.0;
}

float fillAlpha(float normalizedDistance, float hovered) {
  float fill = 1.0 - smoothstep(FADE_START, 1.0, normalizedDistance);
  float anyHover = hoverActive();
  float boost = 1.0 + uHoverFillBoost * hovered * uHoverMix;
  float dim = 1.0 - uHoverOthersDim * anyHover * (1.0 - hovered);
  return uFillAlpha * fill * boost * dim;
}

float thinLine(float distancePx, float widthPx) {
  float halfWidth = 0.5 * widthPx;
  return 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, distancePx);
}

void main() {
  vec2 fpx = ((vUv * 2.0 - 1.0) * uGuardScale * 0.5 + 0.5) * uFieldSize;
  // Field pixels per screen pixel, taken before any discard.
  float fieldPerPx = max(fwidth(fpx.x), 1e-4);

  vec2 base = floor(fpx - 0.5) + 0.5;
  vec4 taps[4];
  taps[0] = texture2D(uField, base / uFieldSize);
  taps[1] = texture2D(uField, (base + vec2(1.0, 0.0)) / uFieldSize);
  taps[2] = texture2D(uField, (base + vec2(0.0, 1.0)) / uFieldSize);
  taps[3] = texture2D(uField, (base + vec2(1.0, 1.0)) / uFieldSize);

  vec4 a = vec4(0.0);
  float da = 1e20;
  for (int i = 0; i < 4; i++) {
    vec4 s = taps[i];
    if (s.w <= 0.0) continue;
    float d = length(fpx - s.xy) / s.w;
    if (d < da) { da = d; a = s; }
  }
  if (da >= 1.0) discard;

  vec4 b = vec4(0.0);
  float db = 1e20;
  for (int i = 0; i < 4; i++) {
    vec4 s = taps[i];
    if (s.w <= 0.0 || abs(s.z - a.z) < 0.5) continue;
    float d = length(fpx - s.xy) / s.w;
    if (d < db) { db = d; b = s; }
  }

  float hoveredA = isHovered(a.z);
  vec3 color = groupColor(a.z);
  float alpha = fillAlpha(da, hoveredA);
  float line = 0.0;

  if (b.w > 0.0 && db < 1.0) {
    // Distance to the boundary where da == db: (db - da) over its gradient.
    vec2 pa = fpx - a.xy;
    vec2 pb = fpx - b.xy;
    vec2 gradient = pb / (max(length(pb), 1e-3) * b.w) - pa / (max(length(pa), 1e-3) * a.w);
    float edgePx = (db - da) / max(length(gradient), 1e-5) / fieldPerPx;
    float hoveredB = isHovered(b.z);
    // Blend the two fills across the boundary so the colour change is anti-aliased.
    float towardB = 0.5 * (1.0 - smoothstep(0.0, 1.0, edgePx));
    color = mix(color, groupColor(b.z), towardB);
    alpha = mix(alpha, fillAlpha(db, hoveredB), towardB);
    // Nested Groupings: heavier and wider between families, lighter inside one.
    float betweenFamilies = abs(groupFamily(a.z) - groupFamily(b.z)) > 0.5 ? 1.0 : 0.0;
    float restAlpha = uNested > 0.5 ? mix(uInnerLineAlpha, uFamilyLineAlpha, betweenFamilies) : uLineAlpha;
    float hoverAlpha = max(restAlpha, uLineHoverAlpha);
    float widthPx = uLineWidthPx * (uNested > 0.5 && betweenFamilies > 0.5 ? FAMILY_LINE_WIDTH : 1.0);
    float strength = mix(restAlpha, hoverAlpha, max(hoveredA, hoveredB) * uHoverMix);
    line = thinLine(edgePx, widthPx) * strength * (1.0 - smoothstep(0.6, 1.0, max(da, db)));
  }

  float contourPx = abs(da - CONTOUR_AT) * a.w / fieldPerPx;
  float anyHover = hoverActive();
  float contourStrength = mix(uContourAlpha, uContourHoverAlpha, hoveredA * uHoverMix)
    * (1.0 - uHoverOthersDim * anyHover * (1.0 - hoveredA));
  line = max(line, thinLine(contourPx, uLineWidthPx) * contourStrength);

  // Line over fill ("over" compositing): ink lines on paper, light lines on the dark canvas.
  vec3 lineColor = uLineColor;
  float outAlpha = line + alpha * (1.0 - line);
  if (outAlpha <= 0.001) discard;
  vec3 outColor = (lineColor * line + color * alpha * (1.0 - line)) / outAlpha;
  gl_FragColor = vec4(outColor, outAlpha * uOpacity);
  // Palette colours are linear; write them in the output colour space like the
  // built-in materials do (no post pass converts them).
  #include <colorspace_fragment>
}
`;
