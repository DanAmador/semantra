import type CameraControls from "camera-controls";
import { Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  captureProjectionFrameFromControls,
  projectionFrameFromView,
  resolveRotationClamp,
} from "./cameraProjectionFrame";

import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";

const EPS = 1e-6;

describe("projectionFrameFromView (capture math)", () => {
  it("uses the view direction as the plane normal (quaternion round-trips through planeNormalFromQuaternion)", () => {
    // An oblique direction, not world-Z.
    const dir = new Vector3(0.3, -0.5, 0.8);
    const frame = projectionFrameFromView(dir, { x: 0, y: 0, z: 0 });

    const recovered = planeNormalFromQuaternion(frame.quaternion);
    const expected = dir.clone().normalize();

    expect(recovered.x).toBeCloseTo(expected.x, 6);
    expect(recovered.y).toBeCloseTo(expected.y, 6);
    expect(recovered.z).toBeCloseTo(expected.z, 6);
  });

  it("copies the target as the frame origin", () => {
    const frame = projectionFrameFromView({ x: 0, y: 0, z: 1 }, { x: 5, y: -2, z: 7 });
    expect(frame.origin).toEqual({ x: 5, y: -2, z: 7 });
  });

  it("reproduces the world-XY frame when looking straight down +Z", () => {
    const frame = projectionFrameFromView({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 });
    const n = planeNormalFromQuaternion(frame.quaternion);
    expect(n.x).toBeCloseTo(0, 6);
    expect(n.y).toBeCloseTo(0, 6);
    expect(n.z).toBeCloseTo(1, 6);
  });

  it("normalizes an unnormalized view direction before deriving the normal", () => {
    const frame = projectionFrameFromView({ x: 0, y: 0, z: 4 }, { x: 0, y: 0, z: 0 });
    const n = planeNormalFromQuaternion(frame.quaternion);
    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 6);
    expect(n.z).toBeCloseTo(1, 6);
  });

  it("falls back to the world-XY normal for a degenerate (zero-length) direction", () => {
    const frame = projectionFrameFromView({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3 });
    const n = planeNormalFromQuaternion(frame.quaternion);
    expect(n.z).toBeCloseTo(1, 6);
    // Origin still tracks the target even in the degenerate case.
    expect(frame.origin).toEqual({ x: 1, y: 2, z: 3 });
  });
});

describe("captureProjectionFrameFromControls (PF5)", () => {
  it("captures normal = normalize(target − position) and origin = target, without moving the camera", () => {
    const target = { x: 0, y: 0, z: 0 };
    const position = { x: 0, y: 0, z: 10 }; // camera above target on +Z, looking toward −Z
    let moved = false;

    const controls = {
      getTarget: (out: Vector3) => out.set(target.x, target.y, target.z),
      getPosition: (out: Vector3) => out.set(position.x, position.y, position.z),
      // Any camera-moving call would flip this — the capture must not call one.
      rotateTo: () => {
        moved = true;
      },
      setPosition: () => {
        moved = true;
      },
    } as unknown as CameraControls;

    const frame = captureProjectionFrameFromControls(controls);
    const n = planeNormalFromQuaternion(frame.quaternion);

    // target − position = (0,0,-10) → normal points toward −Z (the look direction).
    expect(n.x).toBeCloseTo(0, 6);
    expect(n.y).toBeCloseTo(0, 6);
    expect(n.z).toBeCloseTo(-1, 6);
    expect(frame.origin).toEqual({ x: 0, y: 0, z: 0 });
    expect(moved).toBe(false);
  });

  it("captures an oblique frame from an oblique camera pose", () => {
    const controls = {
      getTarget: (out: Vector3) => out.set(0, 0, 0),
      getPosition: (out: Vector3) => out.set(4, 4, 4), // 3D oblique viewpoint
    } as unknown as CameraControls;

    const frame = captureProjectionFrameFromControls(controls);
    const n = planeNormalFromQuaternion(frame.quaternion);
    const expected = new Vector3(-4, -4, -4).normalize();

    expect(n.x).toBeCloseTo(expected.x, 6);
    expect(n.y).toBeCloseTo(expected.y, 6);
    expect(n.z).toBeCloseTo(expected.z, 6);
  });
});

describe("resolveRotationClamp (PF5 rotation lock)", () => {
  it("pins both polar and azimuth to the current angles when a frame is active (2D)", () => {
    const current = { az: 1.23, polar: 0.77 };
    const clamp = resolveRotationClamp(true, current);
    expect(clamp.minPolarAngle).toBe(0.77);
    expect(clamp.maxPolarAngle).toBe(0.77);
    expect(clamp.minAzimuthAngle).toBe(1.23);
    expect(clamp.maxAzimuthAngle).toBe(1.23);
  });

  it("unlocks free orbit when no frame is active (3D): polar 0..π, azimuth unbounded", () => {
    const clamp = resolveRotationClamp(false, { az: 1.23, polar: 0.77 });
    expect(clamp.minPolarAngle).toBe(0);
    expect(clamp.maxPolarAngle).toBeCloseTo(Math.PI, 12);
    expect(clamp.minAzimuthAngle).toBe(-Infinity);
    expect(clamp.maxAzimuthAngle).toBe(Infinity);
  });

  it("locks at an oblique polar (not the legacy π/2 face-on clamp)", () => {
    const obliquePolar = Math.PI * 0.3; // ≈ 54°, a clearly 3D oblique angle
    const clamp = resolveRotationClamp(true, { az: 0, polar: obliquePolar });
    expect(clamp.minPolarAngle).toBe(obliquePolar);
    expect(clamp.maxPolarAngle).toBe(obliquePolar);
    expect(clamp.minPolarAngle).not.toBeCloseTo(Math.PI / 2, EPS);
  });
});
