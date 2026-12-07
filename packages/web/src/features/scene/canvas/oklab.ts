/**
 * OKLab, the perceptual colour space the scene's theme maths runs in (#131):
 * lightness and chroma move evenly across hues, so one rule treats every hue
 * alike. `nodeDotColor` (node dots) and `territoryColors` (dark territories)
 * both use it; `OKLAB_GLSL` is the same pair of conversions for their shaders.
 */

export type Vec3 = [number, number, number];

/** `#rrggbb` to sRGB channels in 0..1. */
export const hexToSrgb = (hex: string): Vec3 =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec3;

/** sRGB channels to `#rrggbb`, clipped to the gamut. */
export const srgbToHex = (rgb: readonly number[]): string =>
  `#${rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, c)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

export const linearToOklab = (rgb: readonly number[]): Vec3 => {
  const [r, g, b] = rgb as Vec3;
  const l = Math.cbrt(Math.max(0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

export const oklabToLinear = (lab: readonly number[]): Vec3 => {
  const [L, a, b] = lab as Vec3;
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

/** A `#rrggbb` colour in OKLab. */
export const hexToOklab = (hex: string): Vec3 => linearToOklab(hexToSrgb(hex).map(srgbToLinear));

/** An OKLab colour as `#rrggbb`, clipped to the sRGB gamut. */
export const oklabToHex = (lab: readonly number[]): string =>
  srgbToHex(oklabToLinear(lab).map((c) => linearToSrgb(Math.min(1, Math.max(0, c)))));

/** A `#rrggbb` colour's OKLCH lightness (0 to 1), chroma and hue (degrees). */
export const oklch = (hex: string) => {
  const [lightness, a, b] = hexToOklab(hex);
  return {
    lightness,
    chroma: Math.hypot(a, b),
    hue: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
  };
};

/** The same conversions in GLSL, on linear RGB: `oklabFromLinear` and `linearFromOklab`. */
export const OKLAB_GLSL = /* glsl */ `
  vec3 oklabFromLinear(vec3 c) {
    float l = pow(max(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929)), 0.0), 1.0 / 3.0);
    float m = pow(max(dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566)), 0.0), 1.0 / 3.0);
    float s = pow(max(dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005)), 0.0), 1.0 / 3.0);
    vec3 lms = vec3(l, m, s);
    return vec3(
      dot(lms, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
      dot(lms, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
      dot(lms, vec3(0.0259040371, 0.7827717662, -0.8086757660))
    );
  }

  vec3 linearFromOklab(vec3 lab) {
    float l = dot(lab, vec3(1.0, 0.3963377774, 0.2158037573));
    float m = dot(lab, vec3(1.0, -0.1055613458, -0.0638541728));
    float s = dot(lab, vec3(1.0, -0.0894841775, -1.2914855480));
    vec3 lms = vec3(l * l * l, m * m * m, s * s * s);
    return vec3(
      dot(lms, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
      dot(lms, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
      dot(lms, vec3(-0.0041960863, -0.7034186147, 1.7076147010))
    );
  }
`;
