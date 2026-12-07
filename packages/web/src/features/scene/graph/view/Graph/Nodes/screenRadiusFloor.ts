import type { Camera } from "three";

/**
 * The smallest radius a dot draws at on screen, in CSS pixels, for a node at the plain degree
 * scale (1). A node's own floor is this times the square root of its instance scale, so a hub
 * still reads larger than a leaf when both are on the floor.
 *
 * Dots are sized in world units, and a Fit on a phone stands the camera far back: a portrait
 * screen sees little across, so a graph some 4 000 units wide needs the camera about 12 000
 * units away, where a dot is under half a pixel. The floor keeps every node a visible mark.
 */
export const NODE_DOT_FLOOR_PX = 1.25;

/**
 * The smallest radius, in CSS pixels, a node's pick target has on screen: the click raycast
 * (`instancedNodeRaycast.ts`) and the GPU hover pass (`InstancedNodesPickingMaterial.ts`) both
 * hold it, so the two stay in step. A finger needs far more room than a cursor: about 44 points
 * across, Apple's minimum touch target.
 */
export const NODE_PICK_FLOOR_PX = { fine: 8, coarse: 22 } as const;

/**
 * GLSL: grows a vertex away from its instance's centre until the instance's radius on screen is
 * at least `floorPx`. `mvPosition` is the vertex in view space, `mvCentre` the instance's centre,
 * and `viewportHeightPx` the height of the buffer drawn into, in the same pixels as `floorPx`.
 * Works for both lenses: clip `w` is the depth in perspective and 1 in orthographic.
 * Every vertex of the sphere is on its surface, so its distance from the centre is the radius.
 */
export const SCREEN_RADIUS_FLOOR_GLSL = /* glsl */ `
  vec4 floorScreenRadius(vec4 mvPosition, vec4 mvCentre, float floorPx, float viewportHeightPx) {
    float radius = length(mvPosition.xyz - mvCentre.xyz);
    float w = max((projectionMatrix * mvCentre).w, 1e-6);
    float radiusPx = radius * projectionMatrix[1][1] * 0.5 * viewportHeightPx / w;
    if (radiusPx <= 0.0 || radiusPx >= floorPx) return mvPosition;
    return vec4(mvCentre.xyz + (mvPosition.xyz - mvCentre.xyz) * (floorPx / radiusPx), mvPosition.w);
  }
`;

/**
 * How many world units one CSS pixel spans at `depth` along the camera's view, the raycast's side
 * of {@link SCREEN_RADIUS_FLOOR_GLSL}. Null when the camera or the viewport can't say.
 */
export const worldUnitsPerPixel = (
  camera: Camera | null | undefined,
  depth: number,
  viewportHeightPx: number,
): number | null => {
  if (!camera || viewportHeightPx <= 0) return null;
  const yScale = camera.projectionMatrix.elements[5];
  if (!(yScale > 0)) return null;
  const parallelRays = (camera as { isOrthographicCamera?: boolean }).isOrthographicCamera === true;
  const w = parallelRays ? 1 : depth;
  if (!(w > 0)) return null;
  return (2 * w) / (yScale * viewportHeightPx);
};
