import { Quaternion, Vector3 } from "three";
import type { Vector3Like } from "three";

import { WORLD_XY_FRAME } from "@/shared/store/simulationConfigStore";
import type { ProjectionFrame } from "@/shared/types/simulation";

/**
 * Captures the projection frame from the camera's current view instead of
 * moving it to a canonical plane: normal = forward view direction, origin =
 * controls target, quaternion = rotation from world +Z to that normal.
 */

// Internal spherical target (not public API). Reads END angles, not the
// animated current, so a quick mode toggle mid-transition doesn't read stale values.
interface CameraControlsInternal {
  _sphericalEnd: { theta: number; phi: number };
}

// Structural type (not camera-controls'/drei's nominal ref types, which diverge)
// so both the drei ref and the raw instance satisfy it.
export interface PoseReadableControls {
  getTarget(out: Vector3, receiveEndValue?: boolean): Vector3;
  getPosition(out: Vector3, receiveEndValue?: boolean): Vector3;
}

export interface TargetAngles {
  /** Azimuth (theta), radians. */
  az: number;
  /** Polar (phi), radians. */
  polar: number;
}

/** Read the controls' END target azimuth/polar (the settled, non-animated pose). */
export function readTargetAngles(controls: object): TargetAngles {
  const internal = controls as unknown as CameraControlsInternal;
  return {
    az: internal._sphericalEnd.theta,
    polar: internal._sphericalEnd.phi,
  };
}

/** Builds a projection frame from a view direction and target point; unnormalized `viewDirection` is fine, near-zero falls back to world-XY. */
export function projectionFrameFromView(
  viewDirection: Vector3Like,
  target: Vector3Like,
): ProjectionFrame {
  const n = new Vector3(viewDirection.x, viewDirection.y, viewDirection.z);
  if (n.lengthSq() < 1e-12) {
    // Degenerate (camera sits on its target) — nothing meaningful to face.
    return {
      quaternion: [...WORLD_XY_FRAME.quaternion],
      origin: { x: target.x, y: target.y, z: target.z },
    };
  }
  n.normalize();
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), n);
  return {
    quaternion: [q.x, q.y, q.z, q.w],
    origin: { x: target.x, y: target.y, z: target.z },
  };
}

/** Captures the frame from live controls without moving the camera, using the END target/position so a mid-flight toggle reads the settled pose. */
export function captureProjectionFrameFromControls(
  controls: PoseReadableControls,
): ProjectionFrame {
  const target = controls.getTarget(new Vector3(), true);
  const position = controls.getPosition(new Vector3(), true);
  const viewDirection = target.clone().sub(position);
  return projectionFrameFromView(viewDirection, target);
}

export interface RotationClamp {
  minPolarAngle: number;
  maxPolarAngle: number;
  minAzimuthAngle: number;
  maxAzimuthAngle: number;
}

/** When a frame is active (2D), pins polar/azimuth to their current values so rotation can't drift from the captured view (truck/dolly stay free); otherwise fully unlocked. */
export function resolveRotationClamp(
  frameActive: boolean,
  current: TargetAngles,
): RotationClamp {
  if (frameActive) {
    return {
      minPolarAngle: current.polar,
      maxPolarAngle: current.polar,
      minAzimuthAngle: current.az,
      maxAzimuthAngle: current.az,
    };
  }
  return {
    minPolarAngle: 0,
    maxPolarAngle: Math.PI,
    minAzimuthAngle: -Infinity,
    maxAzimuthAngle: Infinity,
  };
}
