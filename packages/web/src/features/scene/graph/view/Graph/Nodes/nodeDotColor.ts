import {
  OKLAB_GLSL,
  hexToOklab,
  hexToSrgb,
  linearToSrgb,
  oklabToLinear,
  oklch,
  srgbToHex,
} from "@/features/scene/canvas/oklab";
import type { NodeColorLook } from "@/features/scene/canvas/sceneTheme";

/**
 * The colour a node's dot is drawn in, from its kind colour (#131).
 *
 * 1. Take the kind colour to OKLCH (perceptual lightness, chroma and hue).
 * 2. Give it more chroma (`chromaBoost`), up to `maxChroma`, so pale palette
 *    hues carry and saturated ontology colours stay calm.
 * 3. Hold its lightness in the theme's band, so every dot reads on the
 *    canvas: mid-dark on paper, light on the dark canvas.
 * 4. Back to sRGB (clipped to the gamut), then mix in a touch of the
 *    canvas's ink (`tintAmount`), which keeps the dots in the family.
 *
 * `InstancedNodesMaterial` runs the same steps per fragment through
 * `NODE_DOT_COLOR_GLSL`; this TypeScript twin exists so the look is testable.
 * Keep the two in step.
 */

/** Re-exported for the tests and callers that measure dots. */
export { oklch };

/** The dot colour for a kind colour, as `#rrggbb`. Mirrors `nodeDotColor()` in the shader. */
export const nodeDotColor = (kindHex: string, look: NodeColorLook): string => {
  const [lightness, a, b] = hexToOklab(kindHex);
  const chroma = Math.hypot(a, b);
  const scale = chroma > 1e-5 ? Math.min(chroma * look.chromaBoost, look.maxChroma) / chroma : 0;
  const held = Math.min(look.maxLightness, Math.max(look.minLightness, lightness));
  const dot = oklabToLinear([held, a * scale, b * scale]).map((c) => linearToSrgb(Math.min(1, Math.max(0, c))));
  const tint = hexToSrgb(look.tintColor);
  return srgbToHex(dot.map((c, i) => c + (tint[i]! - c) * look.tintAmount));
};

/**
 * GLSL twin of `nodeDotColor`, for the node fragment shader. Takes the
 * instance colour in linear space (as three.js stores it) and returns the dot
 * colour in sRGB, where the shader does the rest of its shading. Expects
 * `paperLinearToSrgb` and `paperSrgbToLinear` to be defined before it.
 */
export const NODE_DOT_COLOR_GLSL = /* glsl */ `
  uniform float uDotChromaBoost;
  uniform float uDotMaxChroma;
  uniform float uDotMinLightness;
  uniform float uDotMaxLightness;
  uniform vec3 uDotTint;
  uniform float uDotTintAmount;

  ${OKLAB_GLSL}

  vec3 nodeDotColor(vec3 linearColor) {
    vec3 lab = oklabFromLinear(linearColor);
    float chroma = length(lab.yz);
    float scale = chroma > 1e-5 ? min(chroma * uDotChromaBoost, uDotMaxChroma) / chroma : 0.0;
    lab.yz *= scale;
    lab.x = clamp(lab.x, uDotMinLightness, uDotMaxLightness);
    vec3 dotColor = paperLinearToSrgb(clamp(linearFromOklab(lab), 0.0, 1.0));
    return mix(dotColor, uDotTint, uDotTintAmount);
  }
`;
