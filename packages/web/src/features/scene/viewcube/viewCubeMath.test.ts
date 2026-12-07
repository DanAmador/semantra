import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  BOX_MATERIAL_FACE_ORDER,
  CUBE_FACE_NORMALS,
  type CubeFace,
  cameraQuaternionToCubeQuaternion,
  dragDeltaToRotate,
  faceToOrientation,
  normalToFace,
} from "./viewCubeMath";

const HALF_PI = Math.PI / 2;
const ALL_FACES: readonly CubeFace[] = ["+x", "-x", "+y", "-y", "+z", "-z"];

describe("faceToOrientation", () => {
  it.each([
    ["+x", HALF_PI, HALF_PI],
    ["-x", -HALF_PI, HALF_PI],
    ["+y", 0, 0],
    ["-y", 0, Math.PI],
    ["+z", 0, HALF_PI],
    ["-z", Math.PI, HALF_PI],
  ] as const)("%s -> { azimuth, polar }", (face, azimuth, polar) => {
    const result = faceToOrientation(face);
    expect(result.azimuth).toBeCloseTo(azimuth, 10);
    expect(result.polar).toBeCloseTo(polar, 10);
  });

  it("covers all six faces exhaustively (matches BOX_MATERIAL_FACE_ORDER)", () => {
    expect(new Set(BOX_MATERIAL_FACE_ORDER)).toEqual(new Set(ALL_FACES));
    for (const face of ALL_FACES) {
      expect(() => faceToOrientation(face)).not.toThrow();
    }
  });
});

describe("normalToFace", () => {
  it("is the exact inverse of CUBE_FACE_NORMALS", () => {
    for (const face of ALL_FACES) {
      const [x, y, z] = CUBE_FACE_NORMALS[face];
      expect(normalToFace({ x, y, z })).toBe(face);
    }
  });

  it("resolves a slightly perturbed (non axis-perfect) normal by dominant axis", () => {
    // A raycast hit near a box edge can report a normal that isn't perfectly
    // axis-aligned due to floating point noise — dominant-axis resolution
    // should still pick the intended face.
    expect(normalToFace({ x: 0.98, y: 0.1, z: 0.05 })).toBe("+x");
    expect(normalToFace({ x: -0.02, y: -0.99, z: 0.03 })).toBe("-y");
  });
});

describe("cameraQuaternionToCubeQuaternion (mirror)", () => {
  it("is the inverse of the camera quaternion", () => {
    const camQ = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), HALF_PI);
    const cubeQ = cameraQuaternionToCubeQuaternion(camQ);
    const expected = camQ.clone().invert();

    expect(cubeQ.x).toBeCloseTo(expected.x, 10);
    expect(cubeQ.y).toBeCloseTo(expected.y, 10);
    expect(cubeQ.z).toBeCloseTo(expected.z, 10);
    expect(cubeQ.w).toBeCloseTo(expected.w, 10);
  });

  it("the identity camera quaternion mirrors to the identity cube quaternion", () => {
    const cubeQ = cameraQuaternionToCubeQuaternion(new Quaternion());
    expect(cubeQ.x).toBeCloseTo(0, 10);
    expect(cubeQ.y).toBeCloseTo(0, 10);
    expect(cubeQ.z).toBeCloseTo(0, 10);
    expect(cubeQ.w).toBeCloseTo(1, 10);
  });

  it("writes into a supplied scratch target instead of allocating (allocation discipline)", () => {
    const scratch = new Quaternion(99, 99, 99, 99);
    const camQ = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.3);
    const result = cameraQuaternionToCubeQuaternion(camQ, scratch);
    expect(result).toBe(scratch);
    expect(scratch.x).not.toBe(99);
  });

  it("round-trips: for every face, the canonical camera view mirrors such that the SAME face's outward normal rotates to +Z (the fixed HUD-camera axis)", () => {
    // This is a coordinate-invariant algebraic identity, not a per-face
    // coincidence: if the camera is snapped to face F (offset = radius * N_F,
    // looking at the target), THREE's lookAt guarantees camQ maps local +Z to
    // N_F (world). The mirrored cube quaternion is camQ⁻¹, so
    // cubeQ * N_F = camQ⁻¹ * (camQ * localZ) = localZ = (0,0,1) — always,
    // independent of azimuth/polar, including the ±y poles where azimuth is
    // ambiguous (the ambiguity only affects roll about the normal, which
    // this identity doesn't depend on).
    for (const face of ALL_FACES) {
      const { azimuth, polar } = faceToOrientation(face);

      // Reproduce camera-controls' own sequence: position from spherical
      // coords, then `camera.lookAt(target)` (see
      // node_modules/camera-controls/dist/camera-controls.module.js ~line
      // 2241-2242). Must be an actual `Camera` (not a plain `Object3D`) —
      // `Object3D.lookAt` orients isCamera/isLight objects to face TOWARD
      // the target (forward = -Z points at target), but orients plain
      // Object3Ds the opposite way (to be faced FROM the target).
      const camera = new PerspectiveCamera();
      camera.position.setFromSphericalCoords(10, polar, azimuth);
      camera.lookAt(0, 0, 0);

      const cubeQ = cameraQuaternionToCubeQuaternion(camera.quaternion);
      const [nx, ny, nz] = CUBE_FACE_NORMALS[face];
      const rotatedNormal = new Vector3(nx, ny, nz).applyQuaternion(cubeQ);

      // Precision 3 (not 5): at the +y pole, `forward` is exactly parallel
      // to the camera's default up vector, and three.js's `Matrix4.lookAt`
      // applies a small epsilon perturbation internally to avoid a singular
      // basis there — introduces a ~1e-4 deviation that's a property of
      // `lookAt`'s fallback, not of this module's math (every non-pole face
      // round-trips to ~1e-16).
      expect(rotatedNormal.x).toBeCloseTo(0, 3);
      expect(rotatedNormal.y).toBeCloseTo(0, 3);
      expect(rotatedNormal.z).toBeCloseTo(1, 3);
    }
  });
});

describe("dragDeltaToRotate", () => {
  it("inverts and scales dx/dy by sensitivity", () => {
    expect(dragDeltaToRotate(10, -5, 0.01)).toEqual({ dAzimuth: -0.1, dPolar: 0.05 });
  });

  it("zero delta -> zero rotate", () => {
    const result = dragDeltaToRotate(0, 0, 0.02);
    expect(result.dAzimuth).toBeCloseTo(0, 10);
    expect(result.dPolar).toBeCloseTo(0, 10);
  });

  it("scales linearly with sensitivity", () => {
    const a = dragDeltaToRotate(20, 40, 0.01);
    const b = dragDeltaToRotate(20, 40, 0.02);
    expect(b.dAzimuth).toBeCloseTo(a.dAzimuth * 2, 10);
    expect(b.dPolar).toBeCloseTo(a.dPolar * 2, 10);
  });

  it("dx and dy are independent axes", () => {
    const result = dragDeltaToRotate(7, 0, 0.5);
    expect(result.dAzimuth).toBeCloseTo(-3.5, 10);
    expect(result.dPolar).toBeCloseTo(0, 10);
  });
});
