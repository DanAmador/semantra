import { Quaternion } from "three";
import type { QuaternionLike, Vector3Like } from "three";

/**
 * Viewcube pure math core, stateless (derives rotation from the main camera quaternion;
 * all input writes back via camera-controls). `azimuth`/`polar` follow camera-controls'
 * `THREE.Spherical(radius, phi, theta)` convention, matching `cameraDirector.ts`'s `rotateTo`.
 */

export type CubeFace = "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

/** All six faces, in `THREE.BoxGeometry`'s material-group order (0..5). */
export const BOX_MATERIAL_FACE_ORDER: readonly CubeFace[] = [
  "+x",
  "-x",
  "+y",
  "-y",
  "+z",
  "-z",
];

/** Outward unit normal for each face, in cube-local space. */
export const CUBE_FACE_NORMALS: Readonly<Record<CubeFace, readonly [number, number, number]>> = {
  "+x": [1, 0, 0],
  "-x": [-1, 0, 0],
  "+y": [0, 1, 0],
  "-y": [0, -1, 0],
  "+z": [0, 0, 1],
  "-z": [0, 0, -1],
};

export interface SphericalOrientation {
  /** Azimuth (theta), radians — passed as `rotateTo`'s first argument. */
  azimuth: number;
  /** Polar (phi), radians — passed as `rotateTo`'s second argument. */
  polar: number;
}

const HALF_PI = Math.PI / 2;

/**
 * Canonical face -> camera spherical target: solves `offset === radius * normal` for
 * (theta, phi). `+y`/`-y` sit at the poles, where azimuth is irrelevant (`0` by convention).
 */
export function faceToOrientation(face: CubeFace): SphericalOrientation {
  switch (face) {
    case "+x":
      return { azimuth: HALF_PI, polar: HALF_PI };
    case "-x":
      return { azimuth: -HALF_PI, polar: HALF_PI };
    case "+y":
      return { azimuth: 0, polar: 0 };
    case "-y":
      return { azimuth: 0, polar: Math.PI };
    case "+z":
      return { azimuth: 0, polar: HALF_PI };
    case "-z":
      return { azimuth: Math.PI, polar: HALF_PI };
  }
}

/**
 * Inverse of {@link CUBE_FACE_NORMALS}: turns a raycast hit's local-space normal back
 * into a {@link CubeFace} by dominant axis magnitude.
 */
export function normalToFace(normal: Vector3Like): CubeFace {
  const { x, y, z } = normal;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  if (ax >= ay && ax >= az) return x >= 0 ? "+x" : "-x";
  if (ay >= ax && ay >= az) return y >= 0 ? "+y" : "-y";
  return z >= 0 ? "+z" : "-z";
}

/**
 * The HUD cube sits in a fixed-camera scene, so it shows the INVERSE of the main camera's
 * world quaternion (the world spins under a static viewer). Optional `out` for reuse.
 */
export function cameraQuaternionToCubeQuaternion(
  cameraQuaternion: QuaternionLike,
  out: Quaternion = new Quaternion(),
): Quaternion {
  return out
    .set(cameraQuaternion.x, cameraQuaternion.y, cameraQuaternion.z, cameraQuaternion.w)
    .invert();
}

export interface RotateDelta {
  dAzimuth: number;
  dPolar: number;
}

/**
 * Pointer-drag delta (screen pixels) -> `camera-controls.rotate` delta. Sign is inverted:
 * since the cube mirrors the camera, it must rotate opposite the cube for 1:1 cursor tracking.
 */
export function dragDeltaToRotate(dx: number, dy: number, sensitivity: number): RotateDelta {
  return {
    dAzimuth: -dx * sensitivity,
    dPolar: -dy * sensitivity,
  };
}
