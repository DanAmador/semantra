import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLocalQueryTugForce, type LocalQueryTugDescriptor } from "./localQueryTugForce";
import { projectNodeOntoPlane } from "./planeConstraintForce";

// World-XY plane (the Phase-1 frame): normal +Z through the origin.
const flattenXY = (nodes: { x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number }[]) => {
  for (const n of nodes) projectNodeOntoPlane(n, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 1);
};

interface TestNode {
  id: string;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number;
}

const tug = (patch: Partial<LocalQueryTugDescriptor> = {}): LocalQueryTugDescriptor => ({
  id: "tug",
  targetNodeId: "target",
  nodeIds: ["leaf"],
  direction: "in",
  durationMs: 1000,
  startedAt: 1000,
  strength01: 1,
  damping01: 0,
  radius01: 0.5,
  ...patch,
});

describe("createLocalQueryTugForce", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("accelerates inward toward the target", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 0 },
      { id: "leaf", x: 100, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<TestNode>({ tugs: [tug()] });

    force.initialize?.(nodes);
    force(1);

    expect(nodes[1].vx).toBeLessThan(0);
  });

  it("accelerates outward from the target toward the requested shell", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 0 },
      { id: "leaf", x: 10, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<TestNode>({
      tugs: [tug({ direction: "out", radius01: 1 })],
    });

    force.initialize?.(nodes);
    force(1);

    expect(nodes[1].vx).toBeGreaterThan(0);
  });

  it("accelerates toward a directed expansion target", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 0 },
      { id: "leaf", x: 0, y: 100, z: 0, vx: 0, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<TestNode>({
      tugs: [tug({ direction: "out", radius01: 1, targetDirection: { x: 1, y: 0, z: 0 } })],
    });

    force.initialize?.(nodes);
    force(1);

    expect(nodes[1].vx).toBeGreaterThan(0);
    expect(nodes[1].vy).toBeLessThan(0);
  });

  it("moves a node toward a virtual target when it is also the tug target", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "selected", x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<TestNode>({
      tugs: [
        tug({
          targetNodeId: "selected",
          targetPosition: { x: 0, y: 0, z: 0 },
          nodeIds: ["selected"],
          direction: "out",
          radius01: 1,
          targetDirection: { x: 1, y: 0, z: 0 },
        }),
      ],
    });

    force.initialize?.(nodes);
    force(1);

    expect(nodes[0].vx).toBeGreaterThan(0);
  });

  it("uses radial damping against existing velocity (kd tracks kp, PX11)", () => {
    vi.setSystemTime(1100);
    // A node at the target ring (distanceError=0) moving toward it should be
    // slowed by the derived critical-damping term (kd = 2*sqrt(kp*mass)), which
    // is non-zero only when kp is non-zero, so give it a real stiffness.
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 0 },
      { id: "leaf", x: 14, y: 0, z: 0, vx: -10, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<TestNode>({
      tugs: [tug({ direction: "in" })],
      // leaf sits exactly at radiusMin=14 → distanceError≈0, so the only term is
      // the damping (kd) term opposing the inbound velocity.
      mapping: { radiusMin: 14 },
    });

    force.initialize?.(nodes);
    force(1);

    // Damping opposes the -10 inbound velocity → vx pushed toward 0 (greater than -10).
    expect(nodes[1].vx).toBeGreaterThan(-10);
  });

  it("skips fixed nodes", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 0 },
      { id: "leaf", x: 100, y: 0, z: 0, vx: 0, vy: 0, vz: 0, fx: 100 },
    ];
    const force = createLocalQueryTugForce<TestNode>({ tugs: [tug()] });

    force.initialize?.(nodes);
    force(1);

    expect(nodes[1].vx).toBe(0);
  });

  // The tug doesn't zero z itself; the always-last plane-projection constraint
  // owns that, flattening both the leaf and its target and removing residual z velocity.
  it("plane constraint suppresses z motion when composed with the tug", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 100 },
      { id: "leaf", x: 100, y: 0, z: 50, vx: 0, vy: 0, vz: 4 },
    ];
    const force = createLocalQueryTugForce<TestNode>({
      tugs: [tug()],
    });

    force.initialize?.(nodes);
    // Drive force → integrate → plane constraint for a few ticks. The constraint
    // flattens both the target and the leaf onto z=0 and kills normal velocity.
    for (let i = 0; i < 5; i += 1) {
      force(1);
      for (const n of nodes) {
        n.x = (n.x ?? 0) + (n.vx ?? 0);
        n.y = (n.y ?? 0) + (n.vy ?? 0);
        n.z = (n.z ?? 0) + (n.vz ?? 0);
      }
      flattenXY(nodes);
    }

    expect(nodes[1].z).toBe(0);
    expect(nodes[1].vz).toBe(0);
  });

  it("clamps per-tick acceleration", () => {
    vi.setSystemTime(1100);
    const nodes: TestNode[] = [
      { id: "target", x: 0, y: 0, z: 0 },
      { id: "leaf", x: 1000, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<TestNode>({
      tugs: [tug()],
      mapping: { maxAccelMin: 0.25, maxAccelMax: 0.25 },
    });

    force.initialize?.(nodes);
    force(1);

    expect(Math.abs(nodes[1].vx ?? 0)).toBeLessThanOrEqual(2.5);
  });
});

interface DriveNode extends TestNode {
  vx: number;
  vy: number;
  vz: number;
  edgeCount?: number;
}

const drive = (
  force: (a: number) => void,
  nodes: DriveNode[],
  ticks: number,
) => {
  for (let i = 0; i < ticks; i++) {
    force(1);
    for (const nd of nodes) {
      nd.x += nd.vx;
      nd.y += nd.vy;
      nd.z += nd.vz;
      nd.vx *= 0.9;
      nd.vy *= 0.9;
      nd.vz *= 0.9;
    }
  }
};

describe("tug force critical damping (PX11)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("inward tug pulls a leaf toward the target without flying past it", () => {
    vi.setSystemTime(1100);
    const nodes: DriveNode[] = [
      { id: "hub", x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: "leaf", x: 200, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
    ];
    const force = createLocalQueryTugForce<DriveNode>({
      tugs: [tug({ targetNodeId: "hub", nodeIds: ["leaf"], radius01: 0 })],
    });
    force.initialize?.(nodes);
    let minX = Infinity;
    for (let i = 0; i < 400; i++) {
      force(1);
      for (const nd of nodes) {
        nd.x += nd.vx; nd.y += nd.vy; nd.z += nd.vz;
        nd.vx *= 0.9; nd.vy *= 0.9; nd.vz *= 0.9;
      }
      minX = Math.min(minX, nodes[1].x);
    }
    // Target ring ~14 (radius01=0 → radiusMin=14). The overshoot guard caps each
    // inward step so the leaf lands on the ring and never crosses to negative x.
    expect(nodes[1].x).toBeLessThan(60);
    expect(nodes[1].x).toBeGreaterThan(0);
    expect(minX).toBeGreaterThan(0); // guard prevents crossing the target ring
  });

  it("at real inward strength a hub (high edgeCount) moves slower than a leaf (PX11 fix B)", () => {
    vi.setSystemTime(1100);
    // Degree-scaled mass: at real inward strength (0.72) a heavy hub must lag a
    // light leaf. The accel ceiling is divided by mass so the heavy hub clamps
    // lower, and the overshoot guard keeps both on the +x side of the ring.
    const inward = {
      targetNodeId: "hub",
      nodeIds: [] as string[],
      radius01: 0,
      strength01: 0.72,
    };
    const leaf: DriveNode[] = [
      { id: "hub", x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: "leaf", x: 200, y: 0, z: 0, vx: 0, vy: 0, vz: 0, edgeCount: 1 },
    ];
    const hub: DriveNode[] = [
      { id: "hub", x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: "big", x: 200, y: 0, z: 0, vx: 0, vy: 0, vz: 0, edgeCount: 30 },
    ];
    const fL = createLocalQueryTugForce<DriveNode>({
      tugs: [tug({ ...inward, nodeIds: ["leaf"] })],
    });
    const fH = createLocalQueryTugForce<DriveNode>({
      tugs: [tug({ ...inward, nodeIds: ["big"] })],
    });
    fL.initialize?.(leaf);
    fH.initialize?.(hub);
    drive((a) => fL(a), leaf, 10);
    drive((a) => fH(a), hub, 10);
    // Sampled at 10 ticks the light leaf has arrived at the ring while the heavy
    // hub is still mid-flight, mass now visible at real strength.
    expect(leaf[1].x).toBeGreaterThan(0); // no overshoot at real strength
    expect(hub[1].x).toBeGreaterThan(leaf[1].x); // heavy hub lags, mass visible
  });
});
