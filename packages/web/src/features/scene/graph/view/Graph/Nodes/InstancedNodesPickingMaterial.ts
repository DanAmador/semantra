import { ShaderMaterial, Vector2 } from "three";

import { NODE_GEOMETRY_RADIUS, NODE_HOVER_TARGET_RADIUS } from "./nodeConstants";
import { NODE_PICK_FLOOR_PX, SCREEN_RADIUS_FLOOR_GLSL } from "./screenRadiusFloor";

// GLSL encoding `vSlotIndex` (1-indexed) into an RGB base-256 pixel; shared verbatim by node/edge picking shaders so it never drifts from decodeNodeSlotFromPixel. Expects `varying float vSlotIndex;` in scope.
export const SLOT_RGB_ENCODE_GLSL = /* glsl */ `
  float idx = vSlotIndex;
  float r = mod(idx, 256.0) / 255.0;
  float g = mod(floor(idx / 256.0), 256.0) / 255.0;
  float b = mod(floor(idx / 65536.0), 256.0) / 255.0;
  gl_FragColor = vec4(r, g, b, 1.0);
`;

// Renders instanced nodes into an offscreen buffer colored by NodeGpuPool slot, so a 1x1 pixel read resolves the hovered node in O(1); decode with decodeNodeSlotFromPixel.
// Each instance is drawn `uPickScale` times its rendered size, so the small ink dots keep the hover target the old spheres had.
//
// Where several targets cover a pixel, the one whose centre is nearest that pixel on screen wins, and the one nearer the camera only between two equally near (#207), the same rule as the click's raycast (`instancedNodeRaycast.ts`). The depth test does it: each fragment's depth is its distance from its own instance's centre, as a share of the buffer's diagonal, in place of its depth in the scene. With the scene's depth, a target in front took every pixel it covered, so in a dense layout the pointer on one dot hovered its neighbour.
export class InstancedNodesPickingMaterial extends ShaderMaterial {
  constructor() {
    super({
      uniforms: {
        uPickScale: { value: NODE_HOVER_TARGET_RADIUS / NODE_GEOMETRY_RADIUS },
        // The id buffer's size in pixels; `useNodeGpuPicking` sets it before each read.
        uViewport: { value: new Vector2(1, 1) },
        // Hover comes from a cursor: the click raycast's floor for a fine pointer, in the buffer's pixels.
        uPickFloorPx: { value: NODE_PICK_FLOOR_PX.fine },
      },
      vertexShader: /* glsl */ `
        // three injects the mat4 instanceMatrix attribute for InstancedMesh.
        uniform float uPickScale;
        uniform vec2 uViewport;
        uniform float uPickFloorPx;
        varying float vSlotIndex;
        varying vec2 vCentreNdc;
        ${SCREEN_RADIUS_FLOOR_GLSL}

        void main() {
          // All vertices of an instance share gl_InstanceID and its centre, so these varyings
          // are constant across the primitive: no interpolation error, no flat needed.
          vSlotIndex = float(gl_InstanceID) + 1.0;
          mat4 toView = modelViewMatrix * instanceMatrix;
          vec4 mvCentre = toView * vec4(0.0, 0.0, 0.0, 1.0);
          vec4 centre = projectionMatrix * mvCentre;
          vCentreNdc = centre.xy / centre.w;
          // Never smaller on screen than the click raycast's target (\`screenRadiusFloor.ts\`).
          vec4 mvPosition = toView * vec4(position * uPickScale, 1.0);
          gl_Position = projectionMatrix * floorScreenRadius(mvPosition, mvCentre, uPickFloorPx, uViewport.y);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec2 uViewport;
        varying float vSlotIndex;
        varying vec2 vCentreNdc;

        void main() {
          vec2 centrePx = (vCentreNdc * 0.5 + 0.5) * uViewport;
          float fromCentre = distance(gl_FragCoord.xy, centrePx) / length(uViewport);
          // The scene's depth only separates two centres the same distance away.
          gl_FragDepth = clamp(fromCentre + 1e-6 * gl_FragCoord.z, 0.0, 1.0);
          ${SLOT_RGB_ENCODE_GLSL}
        }
      `,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });
  }
}

// Decodes an RGBA pick pixel back to a NodeGpuPool slot (or null for background/miss); pure so it's unit-testable without a GPU. Mirrors the slot+1 encoding above.
export const decodeNodeSlotFromPixel = (
  pixel: Uint8Array | Uint8ClampedArray | number[],
): number | null => {
  // Background is cleared to (0,0,0,0); anything opaque is a real instance.
  if ((pixel[3] ?? 0) < 128) return null;
  const encoded = pixel[0] + pixel[1] * 256 + pixel[2] * 65536;
  const slot = encoded - 1;
  return slot >= 0 ? slot : null;
};
