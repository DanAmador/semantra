import { describe, expect, it } from "vitest";

import { createOriginAlignmentForce } from "./originAlignmentForce";
import { projectNodeOntoPlane } from "./planeConstraintForce";

// World-XY plane (the Phase-1 frame): normal +Z through the origin.
const WORLD_XY_NORMAL = { x: 0, y: 0, z: 1 };
const WORLD_XY_ORIGIN = { x: 0, y: 0, z: 0 };
const flattenXY = (nodes: { x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number }[]) => {
  for (const n of nodes) projectNodeOntoPlane(n, WORLD_XY_NORMAL, WORLD_XY_ORIGIN, 1);
};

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

const createNode = (id: string, x: number, y: number, z = 0, overrides: Partial<TestNode> = {}): TestNode => ({
  id,
  x,
  y,
  z,
  vx: 0,
  vy: 0,
  vz: 0,
  ...overrides,
});

describe("createOriginAlignmentForce", () => {
  it("translates all nodes uniformly by pulling their centroid toward the origin", () => {
    // Two nodes at (10, 0, 0) and (20, 0, 0). Centroid is at (15, 0, 0).
    const nodes = [
      createNode("n1", 10, 0, 0),
      createNode("n2", 20, 0, 0),
    ];

    const force = createOriginAlignmentForce<TestNode>({
      strength: 0.5,
      respectFixed: true,
    });

    force.initialize?.(nodes);
    // alpha=1, pull=0.5, centroid=(15,0,0) => accel = -15*0.5*1 = -7.5; magnitude 7.5
    // exceeds maxPull=4.0, so the pull vector is scaled to -4.0 along X.
    force(1);

    expect(nodes[0]!.vx).toBeCloseTo(-4.0);
    expect(nodes[1]!.vx).toBeCloseTo(-4.0);
    expect(nodes[0]!.vy).toBe(0);
    expect(nodes[1]!.vy).toBe(0);

    // The relative distance/spacing between n1 and n2 remains exactly the same
    const initialSpacing = 20 - 10; // 10
    const finalSpacing = (20 + nodes[1]!.vx) - (10 + nodes[0]!.vx);
    expect(finalSpacing).toBe(initialSpacing);
  });

  it("does not pull fixed/pinned nodes", () => {
    const nodes = [
      createNode("n1", 10, 0, 0, { fx: 10 }),
      createNode("n2", 20, 0, 0),
    ];

    const force = createOriginAlignmentForce<TestNode>({
      strength: 0.2,
      respectFixed: true,
    });

    force.initialize?.(nodes);
    force(1);

    // Pinned node does not receive velocity updates
    expect(nodes[0]!.vx).toBe(0);
    // Unpinned node is translated based on the centroid of active nodes (which is just n2 at 20, 0, 0)
    // active centroid x = 20
    // ax = -20 * 0.2 * 1 = -4.0. Length 4.0 <= maxPull 4.0, so vx = -4.0
    expect(nodes[1]!.vx).toBeCloseTo(-4.0);
  });

  // The force no longer zeroes z itself; composed with the always-last plane
  // constraint, the normal (z) velocity it contributes is removed while the
  // in-plane pull toward the origin is preserved.
  it("plane constraint removes the z velocity the force contributes, keeping in-plane pull", () => {
    const nodes = [
      createNode("n1", 10, 10, 10),
      createNode("n2", 20, 20, 20),
    ];

    const force = createOriginAlignmentForce<TestNode>({
      strength: 0.1,
      respectFixed: true,
    });

    force.initialize?.(nodes);
    force(1);
    // Pure-3D force does pull the centroid's z toward 0 (adds a −z velocity)…
    expect(nodes[0]!.vz).toBeLessThan(0);
    // …but the plane-projection constraint then kills the normal-direction
    // velocity, leaving vz = 0 exactly (the constraint owns flattening now).
    flattenXY(nodes);
    expect(nodes[0]!.vz).toBe(0);
    expect(nodes[1]!.vz).toBe(0);
    // In-plane pull toward the origin survives the constraint.
    expect(nodes[0]!.vx).toBeLessThan(0);
    expect(nodes[0]!.vy).toBeLessThan(0);
  });

  it("settles nodes onto the plane (z → 0) when driven with the plane constraint", () => {
    const nodes = [
      createNode("n1", 10, 10, 40),
      createNode("n2", 20, 20, -60),
    ];
    const force = createOriginAlignmentForce<TestNode>({
      strength: 0.3,
      respectFixed: true,
    });
    force.initialize?.(nodes);
    for (let i = 0; i < 200; i += 1) {
      force(1);
      for (const n of nodes) {
        n.x += n.vx; n.y += n.vy; n.z += n.vz;
        n.vx *= 0.9; n.vy *= 0.9; n.vz *= 0.9;
      }
      flattenXY(nodes);
    }
    // Coplanar and centered in-plane.
    expect(Math.abs(nodes[0]!.z)).toBeLessThan(1e-6);
    expect(Math.abs(nodes[1]!.z)).toBeLessThan(1e-6);
  });
});
