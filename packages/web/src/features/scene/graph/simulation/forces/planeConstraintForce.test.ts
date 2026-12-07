import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  PLANE_CONSTRAINT_HALF_LIFE_MS,
  PLANE_CONSTRAINT_SETTLE_MS,
  PLANE_CONSTRAINT_SOFT_DECAY,
  createPlaneConstraintForce,
  planeNormalFromQuaternion,
  projectNodeOntoPlane,
  resolvePlaneConstraintDecay,
} from "./planeConstraintForce";

interface TestNode {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fx?: number;
  fy?: number;
  fz?: number;
}

const node = (overrides: Partial<TestNode> = {}): TestNode => ({
  id: "node-a",
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  ...overrides,
});

/** Reference normal derived independently via three, for cross-checking. */
const referenceNormal = (quaternion: [number, number, number, number]) =>
  new Vector3(0, 0, 1)
    .applyQuaternion(new Quaternion(...quaternion))
    .normalize();

/** A 45°-about-X tilt: normal must have a non-trivial y AND z component. */
const OBLIQUE_QUAT: [number, number, number, number] = (() => {
  const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 4);
  return [q.x, q.y, q.z, q.w];
})();

const dot = (
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
) => a.x * b.x + a.y * b.y + a.z * b.z;

describe("planeNormalFromQuaternion", () => {
  it("returns world +Z for the identity quaternion (world-XY frame)", () => {
    const n = planeNormalFromQuaternion([0, 0, 0, 1]);
    expect(n.x).toBeCloseTo(0, 6);
    expect(n.y).toBeCloseTo(0, 6);
    expect(n.z).toBeCloseTo(1, 6);
  });

  it("rotates the normal for an oblique frame (not hardcoded z-axis)", () => {
    const n = planeNormalFromQuaternion(OBLIQUE_QUAT);
    const ref = referenceNormal(OBLIQUE_QUAT);
    expect(n.x).toBeCloseTo(ref.x, 6);
    expect(n.y).toBeCloseTo(ref.y, 6);
    expect(n.z).toBeCloseTo(ref.z, 6);
    // A 45° tilt about X: normal ≈ (0, -sin45, cos45), both components live.
    expect(Math.abs(n.y)).toBeGreaterThan(0.5);
    expect(Math.abs(n.z)).toBeGreaterThan(0.5);
  });
});

describe("resolvePlaneConstraintDecay", () => {
  it("is soft (< 1) inside the transition window", () => {
    expect(resolvePlaneConstraintDecay(0)).toBe(PLANE_CONSTRAINT_SOFT_DECAY);
    expect(resolvePlaneConstraintDecay(PLANE_CONSTRAINT_HALF_LIFE_MS)).toBe(
      PLANE_CONSTRAINT_SOFT_DECAY,
    );
    expect(PLANE_CONSTRAINT_SOFT_DECAY).toBeGreaterThan(0);
    expect(PLANE_CONSTRAINT_SOFT_DECAY).toBeLessThan(1);
  });

  it("snaps to hard projection (1) once settled", () => {
    expect(resolvePlaneConstraintDecay(PLANE_CONSTRAINT_SETTLE_MS)).toBe(1);
    expect(resolvePlaneConstraintDecay(PLANE_CONSTRAINT_SETTLE_MS + 1000)).toBe(1);
  });

  it("soft per-tick decay yields a ~0.8s half-life at 60fps", () => {
    // Removing PLANE_CONSTRAINT_SOFT_DECAY of the remaining normal distance each
    // 60fps tick should halve it over PLANE_CONSTRAINT_HALF_LIFE_MS.
    const ticks = Math.round((60 * PLANE_CONSTRAINT_HALF_LIFE_MS) / 1000);
    const remaining = Math.pow(1 - PLANE_CONSTRAINT_SOFT_DECAY, ticks);
    expect(remaining).toBeCloseTo(0.5, 2);
  });
});

describe("projectNodeOntoPlane", () => {
  it("hard projection (decay=1) lands a node exactly on an oblique plane", () => {
    const normal = planeNormalFromQuaternion(OBLIQUE_QUAT);
    const origin = { x: 10, y: -5, z: 3 };
    const n = node({ x: 40, y: 12, z: -7, vx: 2, vy: 2, vz: 2 });

    projectNodeOntoPlane(n, normal, origin, 1);

    // Signed normal distance from the plane must be ~0 after a hard projection.
    const d = dot(normal, { x: n.x - origin.x, y: n.y - origin.y, z: n.z - origin.z });
    expect(d).toBeCloseTo(0, 6);
    // Velocity along the normal is fully removed (no decay factor on velocity).
    const vn = dot(normal, { x: n.vx, y: n.vy, z: n.vz });
    expect(vn).toBeCloseTo(0, 6);
  });

  it("soft decay (< 1) moves the node only partway toward the plane", () => {
    const normal = planeNormalFromQuaternion(OBLIQUE_QUAT);
    const origin = { x: 0, y: 0, z: 0 };
    const start = node({ x: 40, y: 12, z: -7, vx: 1, vy: 1, vz: 1 });
    const d0 = dot(normal, { x: start.x, y: start.y, z: start.z });

    const n = { ...start };
    projectNodeOntoPlane(n, normal, origin, 0.25);

    const d1 = dot(normal, { x: n.x, y: n.y, z: n.z });
    // Partway: distance reduced but not to zero.
    expect(Math.abs(d1)).toBeGreaterThan(1e-3);
    expect(Math.abs(d1)).toBeLessThan(Math.abs(d0));
    expect(d1).toBeCloseTo(d0 * (1 - 0.25), 6);
    // Velocity along the normal is always fully removed, regardless of decay.
    const vn = dot(normal, { x: n.vx, y: n.vy, z: n.vz });
    expect(vn).toBeCloseTo(0, 6);
  });

  it("leaves in-plane position and tangential velocity untouched", () => {
    const normal = { x: 0, y: 0, z: 1 };
    const origin = { x: 0, y: 0, z: 0 };
    const n = node({ x: 17, y: -9, z: 5, vx: 3, vy: -4, vz: 6 });

    projectNodeOntoPlane(n, normal, origin, 1);

    expect(n.x).toBeCloseTo(17, 6);
    expect(n.y).toBeCloseTo(-9, 6);
    expect(n.z).toBeCloseTo(0, 6);
    expect(n.vx).toBeCloseTo(3, 6);
    expect(n.vy).toBeCloseTo(-4, 6);
    expect(n.vz).toBeCloseTo(0, 6);
  });
});

describe("createPlaneConstraintForce", () => {
  const buildForce = (
    nodes: TestNode[],
    opts: {
      quaternion?: [number, number, number, number];
      origin?: { x: number; y: number; z: number };
      /** Simulated elapsed time (ms) at `.constrain()`; creation reads t=0. */
      elapsedMs?: number;
    } = {},
  ) => {
    // Advancing clock: first read (creation `startedAt`) = 0, later reads = elapsedMs.
    const elapsed = opts.elapsedMs ?? PLANE_CONSTRAINT_SETTLE_MS;
    let firstRead = true;
    const now = () => {
      if (firstRead) {
        firstRead = false;
        return 0;
      }
      return elapsed;
    };
    const force = createPlaneConstraintForce<TestNode>({
      normal: planeNormalFromQuaternion(opts.quaternion ?? [0, 0, 0, 1]),
      origin: opts.origin ?? { x: 0, y: 0, z: 0 },
      now,
    });
    force.initialize?.(nodes);
    return force;
  };

  it("hard-projects free nodes onto an oblique plane once settled", () => {
    const nodes = [node({ id: "a", x: 30, y: 20, z: -10, vx: 5, vy: 1, vz: -3 })];
    const normal = planeNormalFromQuaternion(OBLIQUE_QUAT);
    // elapsed defaults to SETTLE_MS ⇒ decay = 1 (hard).
    const force = buildForce(nodes, { quaternion: OBLIQUE_QUAT });

    force.constrain?.();

    const n = nodes[0]!;
    const d = dot(normal, { x: n.x, y: n.y, z: n.z });
    expect(d).toBeCloseTo(0, 6);
    const vn = dot(normal, { x: n.vx, y: n.vy, z: n.vz });
    expect(vn).toBeCloseTo(0, 6);
  });

  it("does NOT move pinned nodes (fx/fy/fz set)", () => {
    const pinned = node({ id: "p", x: 30, y: 20, z: -10, fx: 30, fy: 20, fz: -10 });
    const nodes = [pinned];
    const force = buildForce(nodes, { quaternion: OBLIQUE_QUAT });

    force.constrain?.();

    expect(pinned.x).toBe(30);
    expect(pinned.y).toBe(20);
    expect(pinned.z).toBe(-10);
  });

  it("applies a soft partial pull while transitioning (warm sim)", () => {
    // elapsed = 0 ⇒ freshly changed frame ⇒ soft decay branch.
    const nodes = [node({ id: "a", x: 0, y: 0, z: 40 })];
    const force = buildForce(nodes, { elapsedMs: 0 });

    force.constrain?.();

    const n = nodes[0]!;
    // World-XY plane: z should shrink toward 0 but not reach it in one soft tick.
    expect(n.z).toBeGreaterThan(0);
    expect(n.z).toBeLessThan(40);
    expect(n.z).toBeCloseTo(40 * (1 - PLANE_CONSTRAINT_SOFT_DECAY), 6);
  });
});
