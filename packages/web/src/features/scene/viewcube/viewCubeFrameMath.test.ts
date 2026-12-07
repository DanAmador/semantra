import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  dragDeltaToFrameNormal,
  faceToFrame,
  frameQuaternionToCubeQuaternion,
} from "./viewCubeFrameMath";
import {
  CUBE_FACE_NORMALS,
  cameraQuaternionToCubeQuaternion,
  normalToFace,
  type CubeFace,
} from "./viewCubeMath";

import { projectionFrameFromView } from "@/features/scene/camera/cameraProjectionFrame";
import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";


const ALL_FACES: readonly CubeFace[] = ["+x", "-x", "+y", "-y", "+z", "-z"];
const TARGET = { x: 1, y: -2, z: 3 };

/**
 * The face shown toward the HUD viewer for a given cube quaternion `Qc`: the
 * face whose outward normal, once rotated by `Qc`, points closest to the
 * HUD-forward axis `+Z`. This is the discrete, roll-independent notion the
 * continuity invariant is about.
 */
function shownFace(cubeQuaternion: Quaternion): CubeFace {
  // The normal that lands on +Z is Qc⁻¹ · (+Z); classify it to a face.
  const facing = new Vector3(0, 0, 1).applyQuaternion(cubeQuaternion.clone().invert());
  return normalToFace(facing);
}

/** The 3D cube's shown face for a camera looking along `d` (from `−d`, at the origin). */
function shownFace3DLookingAlong(d: Vector3): CubeFace {
  const camera = new PerspectiveCamera();
  camera.position.copy(d).multiplyScalar(-10); // view direction = target − position = +d
  camera.lookAt(0, 0, 0);
  return shownFace(cameraQuaternionToCubeQuaternion(camera.quaternion));
}

describe("faceToFrame", () => {
  it("captures with view direction = −CUBE_FACE_NORMALS[face] (view the plane FROM that side)", () => {
    for (const face of ALL_FACES) {
      const [nx, ny, nz] = CUBE_FACE_NORMALS[face];
      const expected = projectionFrameFromView({ x: -nx, y: -ny, z: -nz }, TARGET);
      const actual = faceToFrame(face, TARGET);
      expect(actual.quaternion[0]).toBeCloseTo(expected.quaternion[0], 10);
      expect(actual.quaternion[1]).toBeCloseTo(expected.quaternion[1], 10);
      expect(actual.quaternion[2]).toBeCloseTo(expected.quaternion[2], 10);
      expect(actual.quaternion[3]).toBeCloseTo(expected.quaternion[3], 10);
      expect(actual.origin).toEqual(TARGET);
    }
  });

  it("+z selects the world-XY plane (normal ±Z) — the historical 2D plane, sign-relaxed", () => {
    // Only the *plane* must hold, not the exact quaternion: sink projection is
    // sign-invariant in the normal, so ±Z both select the world-XY plane.
    const normal = planeNormalFromQuaternion(faceToFrame("+z", TARGET).quaternion);
    expect(Math.abs(normal.z)).toBeCloseTo(1, 6);
    expect(normal.x).toBeCloseTo(0, 6);
    expect(normal.y).toBeCloseTo(0, 6);
    expect(normal.z).toBeCloseTo(-1, 6); // specifically the view-from-above normal
  });

  it("clicking a face shows THAT face toward the viewer (self-consistent drive↔mirror)", () => {
    for (const face of ALL_FACES) {
      const frame = faceToFrame(face, TARGET);
      const cubeQ = frameQuaternionToCubeQuaternion(new Quaternion(...frame.quaternion));
      expect(shownFace(cubeQ)).toBe(face);
    }
  });

  it("every face's captured frame decodes back to normal = −CUBE_FACE_NORMALS[face]", () => {
    for (const face of ALL_FACES) {
      const frame = faceToFrame(face, TARGET);
      const normal = planeNormalFromQuaternion(frame.quaternion);
      const [nx, ny, nz] = CUBE_FACE_NORMALS[face];
      expect(normal.x).toBeCloseTo(-nx, 5);
      expect(normal.y).toBeCloseTo(-ny, 5);
      expect(normal.z).toBeCloseTo(-nz, 5);
    }
  });

  it("covers all six faces exhaustively without throwing", () => {
    for (const face of ALL_FACES) {
      expect(() => faceToFrame(face, TARGET)).not.toThrow();
    }
  });
});

describe("frameQuaternionToCubeQuaternion (frame mirror, −n / view-from convention)", () => {
  it("shows the −n face: a frame with normal +Z shows the −z face toward the viewer", () => {
    // projectionFrameFromView(+Z) has normal n = +Z, so the shown face is −n = −z.
    const frame = projectionFrameFromView({ x: 0, y: 0, z: 1 }, TARGET);
    const cubeQ = frameQuaternionToCubeQuaternion(new Quaternion(...frame.quaternion));
    expect(shownFace(cubeQ)).toBe("-z");
  });

  it("writes into a supplied scratch target instead of allocating (allocation discipline)", () => {
    const scratch = new Quaternion(99, 99, 99, 99);
    const frameQ = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.4);
    const result = frameQuaternionToCubeQuaternion(frameQ, scratch);
    expect(result).toBe(scratch);
    expect(scratch.x).not.toBe(99);
  });

  it("round-trips: for every face's captured frame, the mirror rotates the −n (= face) normal to +Z", () => {
    for (const face of ALL_FACES) {
      const frame = faceToFrame(face, TARGET);
      const frameQ = new Quaternion(...frame.quaternion);
      const cubeQ = frameQuaternionToCubeQuaternion(frameQ);

      // The shown face's normal is +F (= −n). It must rotate to HUD-forward.
      const [fx, fy, fz] = CUBE_FACE_NORMALS[face];
      const rotated = new Vector3(fx, fy, fz).applyQuaternion(cubeQ);
      // Precision 3 at the ±y poles for the same lookAt-adjacent reason
      // documented in viewCubeMath.test.ts's analogous camera round-trip.
      expect(rotated.x).toBeCloseTo(0, 3);
      expect(rotated.y).toBeCloseTo(0, 3);
      expect(rotated.z).toBeCloseTo(1, 3);
    }
  });
});

describe("2D↔3D continuity (regression — pins the no-flip-on-toggle invariant)", () => {
  // For a frame captured from a camera looking along d, the 2D cube must show the same
  // face the 3D cube shows for that camera; the old delegating mirror violated this by ~180°.
  const DIRECTIONS: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 0], // world +X: 3D shows −X near face
    [0, 0, 1], // world +Z (identity-ish): 3D shows +Z... captured frame shows it too
    [1, 1, 0],
    [1, 0.4, -0.6],
    [-0.3, 0.2, 1],
    [0, 1, 0], // pole
  ];

  it.each(DIRECTIONS)("looking along (%d, %d, %d): 2D shown face === 3D shown face", (dx, dy, dz) => {
    const d = new Vector3(dx, dy, dz).normalize();

    const face3D = shownFace3DLookingAlong(d);

    const frame = projectionFrameFromView(d, { x: 0, y: 0, z: 0 });
    const face2D = shownFace(frameQuaternionToCubeQuaternion(new Quaternion(...frame.quaternion)));

    expect(face2D).toBe(face3D);
  });

  it("the delegating (pre-fix) mirror would FAIL this: it shows the antipodal face", () => {
    // Reproduces the OLD buggy mirror (delegate straight to the camera mirror,
    // i.e. invert the frame quaternion) to prove the regression test above has
    // teeth: looking along +X, 3D shows −X but the delegating mirror shows +X.
    const d = new Vector3(1, 0, 0);
    const face3D = shownFace3DLookingAlong(d); // −x
    const frame = projectionFrameFromView(d, { x: 0, y: 0, z: 0 });

    const delegatingMirror = new Quaternion(...frame.quaternion).invert(); // OLD behavior
    const faceOld = shownFace(delegatingMirror);

    expect(faceOld).not.toBe(face3D);
    expect(faceOld).toBe("+x");
    expect(face3D).toBe("-x");
  });
});

describe("dragDeltaToFrameNormal", () => {
  const sensitivity = 0.01;

  it("zero delta leaves the normal unchanged (within floating point)", () => {
    const start = { x: 0, y: 0, z: 1 };
    const next = dragDeltaToFrameNormal(start, 0, 0, sensitivity);
    expect(next.x).toBeCloseTo(0, 10);
    expect(next.y).toBeCloseTo(0, 10);
    expect(next.z).toBeCloseTo(1, 10);
  });

  it("tilts a +z-facing normal in the expected direction for a rightward drag", () => {
    // Reuses dragDeltaToRotate's own (already-tested) sign convention:
    // dx=10 * sensitivity=0.01 -> dAzimuth = -0.1. Starting azimuth for
    // (0,0,1) is atan2(0,1) = 0, so the new azimuth is exactly -0.1.
    const start = { x: 0, y: 0, z: 1 };
    const next = dragDeltaToFrameNormal(start, 10, 0, sensitivity);
    expect(next.x).toBeCloseTo(Math.sin(-0.1), 10);
    expect(next.y).toBeCloseTo(0, 10);
    expect(next.z).toBeCloseTo(Math.cos(-0.1), 10);
  });

  it("tilts a +z-facing normal in the expected direction for a downward drag", () => {
    // dy=10 * sensitivity=0.01 -> dPolar = -0.1. Starting polar for (0,0,1)
    // is acos(0) = π/2, so the new polar is π/2 - 0.1.
    const start = { x: 0, y: 0, z: 1 };
    const next = dragDeltaToFrameNormal(start, 0, 10, sensitivity);
    const expectedPolar = Math.PI / 2 - 0.1;
    expect(next.x).toBeCloseTo(0, 10);
    expect(next.y).toBeCloseTo(Math.cos(expectedPolar), 10);
    expect(next.z).toBeCloseTo(Math.sin(expectedPolar), 10);
  });

  it("scales monotonically with sensitivity", () => {
    const start = { x: 0, y: 0, z: 1 };
    const small = dragDeltaToFrameNormal(start, 20, 0, 0.005);
    const large = dragDeltaToFrameNormal(start, 20, 0, 0.02);
    expect(Math.abs(large.x)).toBeGreaterThan(Math.abs(small.x));
  });

  it("always returns a unit vector, and stays unit length under repeated application", () => {
    let normal: { x: number; y: number; z: number } = { x: 0, y: 0, z: 1 };
    for (let i = 0; i < 500; i++) {
      normal = dragDeltaToFrameNormal(normal, 3, -2, sensitivity) as {
        x: number;
        y: number;
        z: number;
      };
      const length = Math.hypot(normal.x, normal.y, normal.z);
      expect(length).toBeCloseTo(1, 9);
    }
  });

  it("is stable (does not NaN) when the drag starts exactly at a pole", () => {
    const pole = { x: 0, y: 1, z: 0 };
    const next = dragDeltaToFrameNormal(pole, 5, 5, sensitivity);
    expect(Number.isFinite(next.x)).toBe(true);
    expect(Number.isFinite(next.y)).toBe(true);
    expect(Number.isFinite(next.z)).toBe(true);
    expect(Math.hypot(next.x, next.y, next.z)).toBeCloseTo(1, 9);
  });
});
