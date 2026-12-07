import { MeshBasicMaterial, Vector3 } from "three";

import { DEFAULT_NODE_STYLES } from "./nodeConstants";
import { NODE_DOT_COLOR_GLSL } from "./nodeDotColor";
import { NODE_DOT_FLOOR_PX, SCREEN_RADIUS_FLOOR_GLSL } from "./screenRadiusFloor";

import { SCENE_THEMES, type SceneTheme } from "@/features/scene/canvas/sceneTheme";
import { createNearestFloatTexture } from "@/features/scene/graph/view/Graph/graphTextures";

const createDefaultTexture = () => {
  const size = 2;
  const data = new Float32Array(size * size * 4);
  const defaultOpacity = DEFAULT_NODE_STYLES.default.opacity;

  for (let i = 0; i < size * size; i++) {
    data[i * 4 + 3] = defaultOpacity;
  }

  return createNearestFloatTexture(data, size);
};

const createDefaultEmissiveTexture = () => {
  const size = 2;
  const data = new Float32Array(size * size * 4);
  const defaultEmissive = DEFAULT_NODE_STYLES.default.emissive ?? 0;

  for (let i = 0; i < size * size; i++) {
    data[i * 4] = defaultEmissive;
  }

  return createNearestFloatTexture(data, size);
};

const glslFloat = (value: number): string => (Number.isInteger(value) ? `${value}.0` : String(value));

/** A `#rrggbb` colour as sRGB channels in 0..1 (the shader shades in sRGB). */
const srgb = (hex: string) =>
  new Vector3(...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]));

/** Per-instance emphasis at which a node is fully hovered and fully selected. */
const HOVER_EMPHASIS = DEFAULT_NODE_STYLES.hovered.emissive ?? 1.5;
const ACTIVE_EMPHASIS = DEFAULT_NODE_STYLES.active.emissive ?? 2;

/** Every theme-driven uniform, built from one scene theme. */
const themeUniforms = (theme: SceneTheme) => ({
  uSignal: { value: srgb(theme.signal) },
  uPaper: { value: srgb(theme.background) },
  // The dot colour (see nodeDotColor.ts).
  uDotChromaBoost: { value: theme.node.color.chromaBoost },
  uDotMaxChroma: { value: theme.node.color.maxChroma },
  uDotMinLightness: { value: theme.node.color.minLightness },
  uDotMaxLightness: { value: theme.node.color.maxLightness },
  uDotTint: { value: srgb(theme.node.color.tintColor) },
  uDotTintAmount: { value: theme.node.color.tintAmount },
  // The rim, its hover lift and the selection ring's width.
  uRimShade: { value: theme.node.rim.shade },
  uRimTone: { value: srgb(theme.node.rim.tone) },
  uRimToneAmount: { value: theme.node.rim.toneAmount },
  uRimHoverTone: { value: srgb(theme.node.rim.hoverTone) },
  uRimHoverToneAmount: { value: theme.node.rim.hoverToneAmount },
  uRimWidth: { value: theme.node.rim.width },
  uRimHoverWidth: { value: theme.node.rim.hoverWidth },
  uRimSelectedWidth: { value: theme.node.rim.selectedWidth },
  // Hover and preview lift the body a little toward this tone.
  uEmphasisTone: { value: srgb(theme.node.emphasisTone) },
  uEmphasisAmount: { value: theme.node.emphasisAmount },
  // How much colour a fully dimmed node keeps before it fades into the canvas.
  uDimPresence: { value: theme.node.dimPresence },
});

type ThemeUniforms = ReturnType<typeof themeUniforms>;

/**
 * Nodes as small, flat dots that pop (#128, #131).
 *
 * Unlit: no scene lights, no glossy highlight, no glow. Each dot is its kind
 * colour run through `nodeDotColor` (more chroma, a lightness band that reads
 * on the active canvas, a touch of ink on paper), with a soft view-space key
 * term (the prototype's 0.80 + 0.24 lambert) so a dot stays round when you
 * fly in close. A thin rim of the dot's own hue outlines it: darker on paper,
 * lighter on the dark canvas.
 *
 * The per-instance `emissive` channel is emphasis, not glow. Up to the hovered
 * value (previewed, hovered) the rim widens and moves toward the rim hover tone
 * and the body lifts a little; from there to the active value the rim becomes
 * the signal ring. The emissive texel's second channel rings a stop of a shown
 * path the same way (#236). Dimmed nodes fade toward the canvas.
 *
 * Every colour is a uniform from the scene theme, so `applySceneTheme` switches
 * light and dark in place, with no recompile.
 */
export class InstancedNodesMaterial extends MeshBasicMaterial {
  public readonly uniforms;
  constructor(parameters = {}) {
    super({
      // Base opacity respects default state opacity from nodeConstants
      opacity: DEFAULT_NODE_STYLES.default.opacity,
      // Opaque + hashed/dithered transparency: depth-correct and
      // order-independent, which is the only thing that reads cleanly for a
      // single instanced draw call (no per-instance back-to-front sorting).
      transparent: false,
      depthWrite: true,
      depthTest: true,
      ...parameters,
    });

    // Create default texture so nodes are visible before first frame update
    const defaultTexture = createDefaultTexture();
    const defaultEmissiveTexture = createDefaultEmissiveTexture();

    this.uniforms = {
      ...themeUniforms(SCENE_THEMES.light),
      nodeOpacityTexture: { value: defaultTexture },
      nodeOpacityTextureSize: { value: 2 }, // Match default texture size
      nodeEmissiveTexture: { value: defaultEmissiveTexture },
      // Device pixels; a height of 0 leaves the dots at their world size (`setViewport`).
      uViewportHeight: { value: 0 },
      uDotFloorPx: { value: NODE_DOT_FLOOR_PX },
    };

    this.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);

      shader.vertexShader = shader.vertexShader.replace(
        `#include <common>`,
        `#include <common>
         uniform sampler2D nodeOpacityTexture;
         uniform float nodeOpacityTextureSize;
         uniform sampler2D nodeEmissiveTexture;
         varying vec3 vViewNormal;
         varying vec3 vViewDir;
         varying float vInstanceOpacity;
         varying float vInstanceEmissive;
         varying float vInstanceRing;
         uniform float uViewportHeight;
         uniform float uDotFloorPx;
         ${SCREEN_RADIUS_FLOOR_GLSL}
        `
      );

      // Spheres are uniformly scaled, so the view-space normal needs no instance matrix.
      shader.vertexShader = shader.vertexShader.replace(
        `#include <begin_vertex>`,
        `vViewNormal = normalize(normalMatrix * normal);
         #include <begin_vertex>
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        `#include <project_vertex>`,
        `#include <project_vertex>
        // A dot never draws smaller than its floor on screen (\`screenRadiusFloor.ts\`); a larger
        // node keeps a larger floor, so hubs still read as hubs from far away.
        vec4 mvCentre = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float instanceScale = length(instanceMatrix[0].xyz);
        mvPosition = floorScreenRadius(mvPosition, mvCentre, uDotFloorPx * sqrt(instanceScale), uViewportHeight);
        gl_Position = projectionMatrix * mvPosition;
        // Toward the camera, per vertex: the rim follows the true silhouette in perspective.
        vViewDir = -mvPosition.xyz;
        // Per-instance opacity and emphasis, written by useNodeGeometryApi.ts from
        // nodeConstants.ts DEFAULT_NODE_STYLES (or the saved per-state styles).
        float instanceIndex = float(gl_InstanceID);
        float size = nodeOpacityTextureSize;
        float y = floor(instanceIndex / size);
        float x = mod(instanceIndex, size);
        vec2 opacityUV = vec2((x + 0.5) / size, (y + 0.5) / size);
        vInstanceOpacity = texture2D(nodeOpacityTexture, opacityUV).a;
        vec4 emissiveTexel = texture2D(nodeEmissiveTexture, opacityUV);
        vInstanceEmissive = emissiveTexel.r;
        // 1 for a stop of a shown path (#236), which wears the signal ring.
        vInstanceRing = emissiveTexel.g;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        `#include <common>`,
        `#include <common>
         uniform vec3 uSignal;
         uniform vec3 uPaper;
         uniform float uRimShade;
         uniform vec3 uRimTone;
         uniform float uRimToneAmount;
         uniform vec3 uRimHoverTone;
         uniform float uRimHoverToneAmount;
         uniform float uRimWidth;
         uniform float uRimHoverWidth;
         uniform float uRimSelectedWidth;
         uniform vec3 uEmphasisTone;
         uniform float uEmphasisAmount;
         uniform float uDimPresence;

         vec3 paperLinearToSrgb(vec3 c) {
           return mix(pow(c, vec3(0.41666)) * 1.055 - vec3(0.055), c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
         }
         vec3 paperSrgbToLinear(vec3 c) {
           return mix(pow(c * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045))));
         }
         ${NODE_DOT_COLOR_GLSL}

         varying vec3 vViewNormal;
         varying vec3 vViewDir;
         varying float vInstanceOpacity;
         varying float vInstanceEmissive;
         varying float vInstanceRing;

         // Ordered 4x4 Bayer dither in [0,1). Static (screen position only),
         // so the hashed-transparency pattern doesn't shimmer when the camera
         // moves. MSAA smooths sphere silhouettes; the interior pattern stays.
         float bayerDither(vec2 fragCoord) {
           int x = int(mod(fragCoord.x, 4.0));
           int y = int(mod(fragCoord.y, 4.0));
           int index = x + y * 4;
           float m[16];
           m[0]=0.0;  m[1]=8.0;  m[2]=2.0;  m[3]=10.0;
           m[4]=12.0; m[5]=4.0;  m[6]=14.0; m[7]=6.0;
           m[8]=3.0;  m[9]=11.0; m[10]=1.0; m[11]=9.0;
           m[12]=15.0;m[13]=7.0; m[14]=13.0;m[15]=5.0;
           float value = 0.0;
           for (int i = 0; i < 16; i++) {
             if (i == index) { value = m[i]; }
           }
           return (value + 0.5) / 16.0;
         }
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        /* glsl */ `
            // Hashed transparency: discard fragments below the dither threshold
            // so partial opacity reads as order-independent screen-door
            // translucency. Surviving fragments are fully opaque (depth-correct).
            if (vInstanceOpacity < bayerDither(gl_FragCoord.xy)) discard;

            vec4 diffuseColor = vec4(diffuse, 1.0);
        `
      );

      // After the instance (kind) colour is applied: colour, shade, outline, emphasise, fade.
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
            // The kind colour as a dot that pops on this canvas (nodeDotColor.ts).
            vec3 nodeColor = nodeDotColor(diffuseColor.rgb);
            vec3 rimColor = mix(nodeColor * uRimShade, uRimTone, uRimToneAmount);

            // Emphasis: up to the hover level (previewed, hovered), then selection.
            float emphasis = clamp(vInstanceEmissive / ${glslFloat(HOVER_EMPHASIS)}, 0.0, 1.0);
            float selected = smoothstep(${glslFloat(HOVER_EMPHASIS)}, ${glslFloat(ACTIVE_EMPHASIS)}, vInstanceEmissive);
            nodeColor = mix(nodeColor, uEmphasisTone, emphasis * uEmphasisAmount);

            // Nearly flat: a soft key light fixed in view space, upper left.
            float key = max(dot(normalize(vViewNormal), normalize(vec3(-0.3, 0.5, 1.0))), 0.0);
            nodeColor *= 0.8 + 0.24 * key;

            // A thin rim where the sphere turns away from the camera. Hover
            // widens and lifts it; selection, and a stop of a shown path, make it the signal ring.
            float signalRing = max(selected, vInstanceRing);
            rimColor = mix(rimColor, uRimHoverTone, emphasis * uRimHoverToneAmount);
            rimColor = mix(rimColor, uSignal, signalRing);
            float rimWidth = mix(mix(uRimWidth, uRimHoverWidth, emphasis), uRimSelectedWidth, signalRing);
            float facing = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
            float rim = 1.0 - smoothstep(rimWidth - 0.06, rimWidth + 0.06, facing);
            nodeColor = mix(nodeColor, rimColor, rim);

            // Dimmed nodes recede into the canvas (the prototype's faded groups).
            float presence = smoothstep(0.25, 0.6, vInstanceOpacity);
            nodeColor = mix(uPaper, nodeColor, mix(uDimPresence, 1.0, presence));

            diffuseColor.rgb = paperSrgbToLinear(clamp(nodeColor, 0.0, 1.0));
        `
      );
    };
  }

  /**
   * Switch the dots to another scene theme. Writes the values into the same
   * uniform objects the compiled program holds, so it takes effect on the
   * next frame with no recompile.
   */
  applySceneTheme(theme: SceneTheme): void {
    const next = themeUniforms(theme);
    for (const key of Object.keys(next) as (keyof ThemeUniforms)[]) {
      const target = this.uniforms[key];
      const value = next[key].value;
      if (value instanceof Vector3) (target.value as Vector3).copy(value);
      else (target as { value: number }).value = value;
    }
  }

  /**
   * The canvas's height in CSS pixels and its pixel ratio, for the dots' floor on screen
   * (`screenRadiusFloor.ts`). Uniform writes only, no recompile.
   */
  setViewport(heightCssPx: number, pixelRatio: number): void {
    this.uniforms.uViewportHeight.value = heightCssPx * pixelRatio;
    this.uniforms.uDotFloorPx.value = NODE_DOT_FLOOR_PX * pixelRatio;
  }
}
