import { hexToOklab, oklabToHex } from "@/features/scene/canvas/oklab";
import type { SceneThemeName } from "@/features/scene/canvas/sceneTheme";
import { toCssString } from "@/shared/lib/color";
import { clamp } from "@/shared/lib/math";

/**
 * How a semantic sink is drawn: a flat, paper-and-ink ring over the canvas, behind every note and
 * link. A tint fills it, a thin rim says where it ends, and two hairlines inside say "nearer the
 * middle is a closer match", which is how the force places notes. A Group's territory has soft
 * edges; a sink's are crisp, so the two never read as the same thing.
 */
export interface SinkLook {
  /** Tint at the middle, and what the rim adds to it. */
  fill: number;
  edgeFill: number;
  rim: number;
  ring: number;
  /** A sink's colour is the viewer's choice: held in this OKLCH band so it reads on this canvas. */
  minLightness: number;
  maxLightness: number;
  maxChroma: number;
}

export const SINK_LOOKS: Readonly<Record<SceneThemeName, SinkLook>> = {
  light: { fill: 0.1, edgeFill: 0.12, rim: 0.85, ring: 0.2, minLightness: 0.48, maxLightness: 0.6, maxChroma: 0.14 },
  dark: { fill: 0.08, edgeFill: 0.1, rim: 0.85, ring: 0.2, minLightness: 0.7, maxLightness: 0.82, maxChroma: 0.13 },
};

/** The sink's colour as drawn on a canvas: its own hue, calmed to the canvas's lightness and chroma. */
export const sinkInk = (color: number, themeName: SceneThemeName): string => {
  const { minLightness, maxLightness, maxChroma } = SINK_LOOKS[themeName];
  const [lightness, a, b] = hexToOklab(toCssString(color));
  const chroma = Math.hypot(a, b);
  const scale = chroma > maxChroma ? maxChroma / chroma : 1;
  return oklabToHex([clamp(lightness, minLightness, maxLightness), a * scale, b * scale]);
};

/**
 * How much larger than its radius a sphere looks, seen from `distance` to its centre: the disc drawn
 * through the centre has to be this much larger to end where the sphere's outline does. Null from
 * inside the sphere, where it has no outline.
 */
export const sphereOutlineScale = (radius: number, distance: number): number | null => {
  const ratio = radius / distance;
  return ratio < 0.98 ? 1 / Math.sqrt(1 - ratio * ratio) : null;
};

/** A long name is cut to this many letters, at a word's end when one is near. */
export const MAX_NAME = 28;

/** The most of the Scene's width a name may take: two beside each other in a narrow pane both stay inside it. */
export const NAME_WIDTH_SHARE = 0.58;

export const sinkNameOnScene = (name: string, most = MAX_NAME): string => {
  const letters = Array.from(name);
  if (letters.length <= most) return name;
  // One letter past the cut: a word that ends right there stays whole.
  const space = letters.slice(0, most).lastIndexOf(" ");
  return `${letters.slice(0, space > most / 2 ? space : most - 1).join("").trimEnd()}…`;
};

/** The disc's corners span this many radii, so the rim and its soft edge are never cut. */
export const SINK_DISC_REACH = 1.12;

/**
 * Turns the unit quad to face the eye along the line to the sink's centre (exact off to the side
 * too), sized to the sphere's outline, and lays it at the far plane: behind every note and link.
 */
export const SINK_VERTEX_SHADER = /* glsl */ `
uniform float uRadius;
varying vec2 vAt;
void main() {
  vAt = position.xy * ${SINK_DISC_REACH.toFixed(2)};
  vec3 center = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  bool perspective = projectionMatrix[2][3] == -1.0;
  vec3 toEye = perspective ? normalize(-center) : vec3(0.0, 0.0, 1.0);
  float ratio = perspective ? uRadius / length(center) : 0.0;
  if (ratio >= 0.98) {
    // Inside the sink: no outline to draw. Outside the clip volume.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toEye));
  vec3 up = cross(toEye, right);
  float size = uRadius / sqrt(1.0 - ratio * ratio);
  gl_Position = projectionMatrix * vec4(center + (right * vAt.x + up * vAt.y) * size, 1.0);
  gl_Position.z = gl_Position.w;
}
`;

export const SINK_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uRimInk;
uniform float uFill;
uniform float uEdgeFill;
uniform float uRim;
uniform float uRing;
/** 0 at rest, 1 pointed at or selected. */
uniform float uHot;
/** 1 while the sink holds nothing: a dashed rim, and no rings. */
uniform float uEmpty;
varying vec2 vAt;

float line(float distancePx, float widthPx) {
  return 1.0 - smoothstep(0.5 * widthPx - 0.5, 0.5 * widthPx + 0.5, distancePx);
}

void main() {
  float r = length(vAt);
  float perPx = max(length(vec2(dFdx(r), dFdy(r))), 1e-5);
  float radiusPx = 1.0 / perPx;

  float inside = 1.0 - smoothstep(1.0 - perPx, 1.0 + perPx, r);
  float edge = r * r * r * r;
  float fill = (uFill + uEdgeFill * edge) * mix(1.0, 1.7, uHot) * mix(1.0, 0.4, uEmpty) * inside;

  // The rings go before they would crowd a sink that is small on screen.
  float room = smoothstep(45.0, 90.0, radiusPx) * (1.0 - uEmpty);
  float rings = max(line(abs(r - 0.34) / perPx, 1.0), line(abs(r - 0.67) / perPx, 1.0)) * uRing * room;

  float rim = line(abs(r - 1.0) / perPx, mix(1.5, 2.5, uHot)) * uRim;
  // A fixed, whole number of dashes: even all the way round, and the circle closes.
  float along = abs(fract((atan(vAt.y, vAt.x) / 6.2831853 + 0.5) * 72.0) - 0.5);
  rim *= mix(1.0, smoothstep(0.18, 0.28, along), uEmpty);

  float drawn = max(rings, rim);
  float alpha = drawn + fill * (1.0 - drawn);
  if (alpha <= 0.002) discard;
  vec3 lineInk = rim > rings ? uRimInk : uInk;
  gl_FragColor = vec4((lineInk * drawn + uInk * fill * (1.0 - drawn)) / alpha, alpha);
  #include <colorspace_fragment>
}
`;

