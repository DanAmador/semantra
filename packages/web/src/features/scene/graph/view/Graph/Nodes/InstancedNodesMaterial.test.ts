import { describe, expect, it } from "vitest";

import { InstancedNodesMaterial } from "./InstancedNodesMaterial";
import { NODE_DOT_COLOR_GLSL } from "./nodeDotColor";

import { SCENE_THEMES, type SceneTheme } from "@/features/scene/canvas/sceneTheme";

const compileMaterialShader = (material = new InstancedNodesMaterial()) => {
  const shader = {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: `
      #include <common>
      void main() {
        #include <begin_vertex>
        #include <project_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      void main() {
        vec4 diffuseColor = vec4( diffuse, opacity );
        #include <color_fragment>
        #include <opaque_fragment>
      }
    `,
  };

  material.onBeforeCompile(shader as never, null as never);

  return shader;
};

/** The shader shades in sRGB, like the prototype, so its colour uniforms are sRGB triplets. */
const sameSrgb = (actual: { x: number; y: number; z: number }, hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  expect(actual.x).toBeCloseTo(r!, 5);
  expect(actual.y).toBeCloseTo(g!, 5);
  expect(actual.z).toBeCloseTo(b!, 5);
};

const expectThemeUniforms = (material: InstancedNodesMaterial, theme: SceneTheme) => {
  const u = material.uniforms;
  sameSrgb(u.uSignal.value, theme.signal);
  sameSrgb(u.uPaper.value, theme.background);
  sameSrgb(u.uDotTint.value, theme.node.color.tintColor);
  expect(u.uDotTintAmount.value).toBe(theme.node.color.tintAmount);
  expect(u.uDotChromaBoost.value).toBe(theme.node.color.chromaBoost);
  expect(u.uDotMaxChroma.value).toBe(theme.node.color.maxChroma);
  expect(u.uDotMinLightness.value).toBe(theme.node.color.minLightness);
  expect(u.uDotMaxLightness.value).toBe(theme.node.color.maxLightness);
  expect(u.uRimShade.value).toBe(theme.node.rim.shade);
  sameSrgb(u.uRimTone.value, theme.node.rim.tone);
  expect(u.uRimToneAmount.value).toBe(theme.node.rim.toneAmount);
  sameSrgb(u.uRimHoverTone.value, theme.node.rim.hoverTone);
  expect(u.uRimHoverToneAmount.value).toBe(theme.node.rim.hoverToneAmount);
  expect(u.uRimWidth.value).toBe(theme.node.rim.width);
  expect(u.uRimHoverWidth.value).toBe(theme.node.rim.hoverWidth);
  expect(u.uRimSelectedWidth.value).toBe(theme.node.rim.selectedWidth);
  sameSrgb(u.uEmphasisTone.value, theme.node.emphasisTone);
  expect(u.uEmphasisAmount.value).toBe(theme.node.emphasisAmount);
  expect(u.uDimPresence.value).toBe(theme.node.dimPresence);
};

describe("InstancedNodesMaterial", () => {
  it("renders opaque so depth sorting is correct for the instanced draw call", () => {
    const material = new InstancedNodesMaterial();
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);
  });

  it("discards via hashed dither before committing an opaque fragment", () => {
    const shader = compileMaterialShader();

    const discardIndex = shader.fragmentShader.indexOf(
      "if (vInstanceOpacity < bayerDither(gl_FragCoord.xy)) discard;"
    );
    const diffuseIndex = shader.fragmentShader.indexOf("vec4 diffuseColor = vec4(diffuse, 1.0);");

    expect(discardIndex).toBeGreaterThan(-1);
    expect(diffuseIndex).toBeGreaterThan(discardIndex);
  });

  it("stays flat: unlit, no scene lights, no glossy highlight, no glow", () => {
    const material = new InstancedNodesMaterial();
    // An unlit material: the scene's lights and environment never touch the dots.
    expect(material.type).toBe("MeshBasicMaterial");

    const shader = compileMaterialShader();
    expect(shader.fragmentShader).not.toContain("totalEmissiveRadiance");
    expect(shader.fragmentShader).not.toContain("specular");
  });
});

describe("nodes that pop, in light and dark (#131)", () => {
  it("starts on the light theme", () => {
    expectThemeUniforms(new InstancedNodesMaterial(), SCENE_THEMES.light);
  });

  it("switches every theme uniform in place, without a recompile", () => {
    const material = new InstancedNodesMaterial();
    const shader = compileMaterialShader(material);
    const uniformObject = material.uniforms.uPaper;
    const version = material.version;

    material.applySceneTheme(SCENE_THEMES.dark);
    expectThemeUniforms(material, SCENE_THEMES.dark);
    // Same uniform objects the compiled shader holds, so the next frame draws dark.
    expect(material.uniforms.uPaper).toBe(uniformObject);
    expect(shader.uniforms.uPaper).toBe(uniformObject);
    expect(material.version).toBe(version);

    material.applySceneTheme(SCENE_THEMES.light);
    expectThemeUniforms(material, SCENE_THEMES.light);
  });

  it("draws the kind colour through nodeDotColor, right after the instance colour", () => {
    const shader = compileMaterialShader();
    const kindColour = shader.fragmentShader.indexOf("#include <color_fragment>");
    const dot = shader.fragmentShader.indexOf("vec3 nodeColor = nodeDotColor(diffuseColor.rgb);");
    const back = shader.fragmentShader.indexOf("diffuseColor.rgb = paperSrgbToLinear(clamp(nodeColor, 0.0, 1.0));");
    expect(shader.fragmentShader).toContain(NODE_DOT_COLOR_GLSL.trim().slice(0, 60));
    expect(kindColour).toBeGreaterThan(-1);
    expect(dot).toBeGreaterThan(kindColour);
    expect(back).toBeGreaterThan(dot);
    // The paper look's half-ink recipe is gone.
    expect(shader.fragmentShader).not.toContain("paperCapChroma");
  });

  it("draws a thin rim from the view direction, so it hugs the silhouette in perspective", () => {
    const shader = compileMaterialShader();
    expect(shader.vertexShader).toContain("vViewDir = -mvPosition.xyz;");
    expect(shader.fragmentShader).toContain("float facing = abs(dot(normalize(vViewNormal), normalize(vViewDir)));");
    expect(shader.fragmentShader).toContain("float rim = 1.0 - smoothstep(rimWidth - 0.06, rimWidth + 0.06, facing);");
    expect(shader.fragmentShader).toContain("nodeColor = mix(nodeColor, rimColor, rim);");
  });

  it("hover lifts the rim, selection makes it the signal ring (the dot keeps its hue)", () => {
    const shader = compileMaterialShader();
    const hover = shader.fragmentShader.indexOf("rimColor = mix(rimColor, uRimHoverTone, emphasis * uRimHoverToneAmount);");
    const ring = shader.fragmentShader.indexOf("rimColor = mix(rimColor, uSignal, signalRing);");
    const apply = shader.fragmentShader.indexOf("nodeColor = mix(nodeColor, rimColor, rim);");
    expect(hover).toBeGreaterThan(-1);
    expect(ring).toBeGreaterThan(hover);
    expect(apply).toBeGreaterThan(ring);
    // Selection no longer floods the whole dot with the signal.
    expect(shader.fragmentShader).not.toContain("mix(nodeColor, uSignal, signalMix)");
  });

  it("rings a stop of a shown path in the signal, as selection does, from the emissive texel's second channel (#236)", () => {
    const shader = compileMaterialShader();
    expect(shader.vertexShader).toContain("vInstanceRing = emissiveTexel.g;");
    expect(shader.fragmentShader).toContain("float signalRing = max(selected, vInstanceRing);");
    expect(shader.fragmentShader).toContain("uRimSelectedWidth, signalRing);");
    // The ring is drawn on the dot, so it keeps the dot's floor on screen.
    expect(shader.vertexShader.indexOf("floorScreenRadius(")).toBeGreaterThan(-1);
  });

  it("fades dimmed nodes toward the canvas, not toward black", () => {
    const shader = compileMaterialShader();
    expect(shader.fragmentShader).toContain("mix(uPaper, nodeColor,");
    expect(shader.fragmentShader).not.toContain("vec3(luma) * 0.6");
  });
});
