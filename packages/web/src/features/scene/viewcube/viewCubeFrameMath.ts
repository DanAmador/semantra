import { Quaternion, Vector3 } from "three";
import type { QuaternionLike, Vector3Like } from "three";

import { CUBE_FACE_NORMALS, dragDeltaToRotate, type CubeFace } from "./viewCubeMath";

import { projectionFrameFromView } from "@/features/scene/camera/cameraProjectionFrame";
import type { ProjectionFrame } from "@/shared/types/simulation";


/**
 * Re-orients the PROJECTION FRAME in 2D instead of the (locked) camera; pure
 * functions, never mutating the frame in place (rewritten by `ViewCube.tsx`).
 * A frame's `+Z` maps to the view direction (opposite of a camera's `+Z =
 * −forward`), so mirroring it like a camera would show the far face; both
 * functions below flip the sign (`−n`) to stay consistent with the 3D cube.
 */

// Scratch objects reused every frame by the useFrame mirror path; safe since JS is single-threaded.
const HUD_FORWARD = new Vector3(0, 0, 1);
const scratchFrameQuat = new Quaternion();
const scratchNormal = new Vector3();
const scratchViewFrom = new Vector3();

/**
 * Canonical face -> captured `ProjectionFrame`, origin at `target`. Clicking face `F`
 * means "view from `F`", so the captured normal is `−F`, which the mirror shows as `+F`.
 */
export function faceToFrame(face: CubeFace, target: Vector3Like): ProjectionFrame {
  const [fx, fy, fz] = CUBE_FACE_NORMALS[face];
  // View FROM the F side → view direction = −F.
  return projectionFrameFromView({ x: -fx, y: -fy, z: -fz }, target);
}

/**
 * Mirror for 2D: orients the cube so the frame's `−n` face points at the viewer, per the
 * module header. Optional `out` lets the `useFrame` mirror reuse a scratch `Quaternion`.
 */
export function frameQuaternionToCubeQuaternion(
  frameQuaternion: QuaternionLike,
  out: Quaternion = new Quaternion(),
): Quaternion {
  scratchFrameQuat.set(
    frameQuaternion.x,
    frameQuaternion.y,
    frameQuaternion.z,
    frameQuaternion.w,
  );
  scratchNormal.copy(HUD_FORWARD).applyQuaternion(scratchFrameQuat);
  // Rotate −n (the view-from face) onto HUD-forward.
  scratchViewFrom.copy(scratchNormal).negate();
  return out.setFromUnitVectors(scratchViewFrom, HUD_FORWARD);
}

/** Clamp margin around the poles (normal ≈ ±world-Y) to keep azimuth well-defined. */
const POLAR_EPSILON = 1e-4;

/**
 * Tilts `currentNormal` by a pointer-drag delta, reusing {@link dragDeltaToRotate}'s
 * (dAzimuth, dPolar) applied to the normal's own spherical coordinates. Always unit-length.
 */
export function dragDeltaToFrameNormal(
  currentNormal: Vector3Like,
  dx: number,
  dy: number,
  sensitivity: number,
): Vector3Like {
  const { dAzimuth, dPolar } = dragDeltaToRotate(dx, dy, sensitivity);

  const len = Math.hypot(currentNormal.x, currentNormal.y, currentNormal.z) || 1;
  const uy = currentNormal.y / len;
  const ux = currentNormal.x / len;
  const uz = currentNormal.z / len;

  const polar = Math.acos(Math.min(1, Math.max(-1, uy)));
  const azimuth = Math.atan2(ux, uz);

  const nextPolar = Math.min(Math.PI - POLAR_EPSILON, Math.max(POLAR_EPSILON, polar + dPolar));
  const nextAzimuth = azimuth + dAzimuth;

  const sinPolar = Math.sin(nextPolar);
  return {
    x: sinPolar * Math.sin(nextAzimuth),
    y: Math.cos(nextPolar),
    z: sinPolar * Math.cos(nextAzimuth),
  };
}
