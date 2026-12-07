import { describe, expect, it } from "vitest";

import { projectNodeOntoPlane } from "./planeConstraintForce";
import {
  createSemanticShellFieldForce,
  type SemanticShellFrame,
} from "./semanticShellFieldForce";

// The Phase-1 world-XY frame: plane normal +Z through the origin.
const WORLD_XY_FRAME: SemanticShellFrame = {
  normal: { x: 0, y: 0, z: 1 },
  origin: { x: 0, y: 0, z: 0 },
};

interface TestNode {
  id: string;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
}

const node = (overrides: Partial<TestNode> = {}): TestNode => ({
  id: "node-a", x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ...overrides,
});

const settle = (force: (a: number) => void, nodes: TestNode[], ticks = 400) => {
  for (let i = 0; i < ticks; i += 1) {
    force(1);
    for (const n of nodes) {
      n.x += n.vx; n.y += n.vy; n.z += n.vz;
      n.vx *= 0.9; n.vy *= 0.9; n.vz *= 0.9;
    }
  }
};

const sink = (id: string, x: number, radius01 = 0.5) => ({
  id,
  position: { x, y: 0, z: 0 },
  shell: { radius01 },
});

const makeForce = (
  sinks: ReturnType<typeof sink>[],
  influence: (nodeId: string, sinkId: string) => number,
  influenced: (sinkId: string) => readonly string[],
  frame: SemanticShellFrame | null = null,
) =>
  createSemanticShellFieldForce<TestNode>({
    sinks,
    getNodeId: (n) => n.id,
    getNodeInfluenceSigned: influence,
    getNodesInfluencedBySink: influenced,
    frame,
    mapping: { radiusMin: 100, radiusMax: 100 }, // radius01 irrelevant → R = 100
  });

describe("semantic sink force (Venn model)", () => {
  it("strictly contains the top match after post-layout projection", () => {
    const nodes = [node({ id: "brazil", x: 500, y: 0, z: 0, vx: 120 })];
    const force = makeForce([sink("latin-america", 0)], () => 1, () => ["brazil"]);
    force.initialize?.(nodes);
    force.constrain?.();

    const distance = Math.hypot(nodes[0]!.x, nodes[0]!.y, nodes[0]!.z);
    expect(distance).toBeLessThanOrEqual(94 + 1e-9);
    expect(nodes[0]!.vx).toBeLessThanOrEqual(0);
  });

  // Composed with the always-last plane constraint (world-XY), a node lifted far
  // off the plane is pulled into strict XY containment (radius ≤ R − INNER_PADDING
  // = 94) and the constraint flattens it onto z = 0.
  it("uses the active plane for strict containment (constraint owns flattening)", () => {
    const nodes = [node({ id: "planar", x: 500, y: 0, z: 10_000 })];
    const force = makeForce([sink("a", 0)], () => 1, () => ["planar"], WORLD_XY_FRAME);
    force.initialize?.(nodes);
    // Production order per tick: semantic constrain() → always-last plane projection.
    for (let i = 0; i < 8; i += 1) {
      force.constrain?.();
      projectNodeOntoPlane(nodes[0]!, WORLD_XY_FRAME.normal, WORLD_XY_FRAME.origin, 1);
    }

    expect(Math.hypot(nodes[0]!.x, nodes[0]!.y)).toBeLessThanOrEqual(94 + 1e-9);
    expect(Math.abs(nodes[0]!.z)).toBeLessThan(1e-6);
  });

  // A captured node landing exactly on the sink center exercises axisFor's
  // degenerate fallback; with the world-XY frame the fallback stays in z=0.
  it("projected fallback axis keeps a centered node in-plane for world-XY", () => {
    const nodes = [node({ id: "centered", x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 })];
    const force = makeForce([sink("a", 0)], () => 1, () => ["centered"], WORLD_XY_FRAME);
    force.initialize?.(nodes);
    for (let i = 0; i < 8; i += 1) {
      force.constrain?.();
      projectNodeOntoPlane(nodes[0]!, WORLD_XY_FRAME.normal, WORLD_XY_FRAME.origin, 1);
    }
    // Placed on its ring (not NaN / not off-plane), coplanar with z = 0.
    expect(Number.isFinite(nodes[0]!.x)).toBe(true);
    expect(Number.isFinite(nodes[0]!.y)).toBe(true);
    expect(nodes[0]!.z).toBe(0);
    expect(Math.hypot(nodes[0]!.x, nodes[0]!.y)).toBeLessThanOrEqual(94 + 1e-9);
  });

  it("packs core members apart without letting either leave the sink", () => {
    const nodes = [
      node({ id: "first", x: 0, y: 0, z: 0 }),
      node({ id: "second", x: 0, y: 0, z: 0 }),
    ];
    const force = makeForce([sink("a", 0)], () => 1, () => ["first", "second"]);
    force.initialize?.(nodes);
    force.constrain?.();

    const separation = Math.hypot(
      nodes[1]!.x - nodes[0]!.x,
      nodes[1]!.y - nodes[0]!.y,
      nodes[1]!.z - nodes[0]!.z,
    );
    expect(separation).toBeGreaterThan(20);
    for (const member of nodes) {
      expect(Math.hypot(member.x, member.y, member.z)).toBeLessThanOrEqual(94 + 1e-9);
    }
  });

  it("leaves non-matching nodes untouched", () => {
    const nodes = [node({ x: 10 })];
    const force = makeForce([sink("a", 200)], () => 0, () => []);
    force.initialize?.(nodes);
    force(1);
    expect(nodes[0]!.vx).toBe(0);
    expect(nodes[0]!.vy).toBe(0);
    expect(nodes[0]!.vz).toBe(0);
  });

  it("parks the top match (w=1) at the core-exclusion ring, not the rim", () => {
    const nodes = [node({ x: 500 })];
    const force = makeForce([sink("a", 0)], () => 1, () => ["node-a"]);
    force.initialize?.(nodes);
    settle(force, nodes);
    // R=100, w=1 → target ring max(0.08·100, 100·(1−1)) = 8
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(30);
    expect(Math.abs(nodes[0]!.x)).toBeGreaterThan(1);
  });

  it("parks a threshold-edge match (w→0.05) near the rim", () => {
    const nodes = [node({ x: 500 })];
    const force = makeForce([sink("a", 0)], () => 0.05, () => ["node-a"]);
    force.initialize?.(nodes);
    settle(force, nodes, 1200); // low capture weight → slower convergence
    // squared falloff: target ring = 100·(1−0.05)² ≈ 90 (still near the rim)
    expect(Math.abs(nodes[0]!.x)).toBeGreaterThan(75);
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(115);
  });

  it("center-bias: a mid match (w=0.5) sits well inside the disc (squared falloff)", () => {
    const nodes = [node({ x: 500 })];
    const force = makeForce([sink("a", 0)], () => 0.5, () => ["node-a"]);
    force.initialize?.(nodes);
    settle(force, nodes, 800);
    // squared falloff: target ring = 100·(1−0.5)² = 25 (linear falloff would be 50).
    // This is what the center-bias buys: mid matches sink toward the core, not the rim.
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(40); // fails on linear (~50), passes on squared (~25)
    expect(Math.abs(nodes[0]!.x)).toBeGreaterThan(10);
  });

  it("stronger similarity pulls deeper: w=0.9 settles closer than w=0.3", () => {
    const strongNodes = [node({ id: "strong", x: 500 })];
    const weakNodes = [node({ id: "weak", x: 500 })];
    const strong = makeForce([sink("a", 0)], () => 0.9, () => ["strong"]);
    const weak = makeForce([sink("a", 0)], () => 0.3, () => ["weak"]);
    strong.initialize?.(strongNodes);
    weak.initialize?.(weakNodes);
    settle(strong, strongNodes);
    settle(weak, weakNodes);
    expect(Math.abs(strongNodes[0]!.x)).toBeLessThan(Math.abs(weakNodes[0]!.x));
  });

  it("Venn: equal dual membership settles near the midpoint of two disjoint sinks", () => {
    const nodes = [node({ id: "shared", x: 10 })];
    const force = makeForce(
      [sink("a", 0), sink("b", 300)],
      () => 0.8,
      () => ["shared"],
    );
    force.initialize?.(nodes);
    settle(force, nodes);
    expect(nodes[0]!.x).toBeGreaterThan(110);
    expect(nodes[0]!.x).toBeLessThan(190);
  });

  it("Venn: unequal membership biases toward the stronger sink proportionally", () => {
    const nodes = [node({ id: "shared", x: 150 })];
    const force = makeForce(
      [sink("a", 0), sink("b", 300)],
      (_n, sinkId) => (sinkId === "a" ? 0.9 : 0.3),
      () => ["shared"],
    );
    force.initialize?.(nodes);
    settle(force, nodes);
    // centroid = (0.9·0 + 0.3·300)/1.2 = 75 → must settle left of midpoint
    expect(nodes[0]!.x).toBeLessThan(140);
  });

  it("respects pinned nodes (fx/fy/fz set)", () => {
    const pinned = node({ x: 500 }) as TestNode & { fx?: number };
    pinned.fx = 500;
    const force = makeForce([sink("a", 0)], () => 1, () => ["node-a"]);
    force.initialize?.([pinned as TestNode]);
    force(1);
    expect(pinned.vx).toBe(0);
  });

  it("captured node does not cross the core: lands on the target ring, never past it (PX11 fix A)", () => {
    const nodes = [node({ x: 500 })];
    const force = makeForce([sink("a", 0)], () => 1, () => ["node-a"]);
    force.initialize?.(nodes);
    let minX = Infinity;
    for (let i = 0; i < 600; i++) {
      force(1);
      nodes[0]!.x += nodes[0]!.vx; nodes[0]!.vx *= 0.9;
      minX = Math.min(minX, nodes[0]!.x);
    }
    // targetR = max(0.08·100, 100·(1−1)) = 8. The discrete overshoot guard caps each
    // inward step so the node's radius never drops below targetR (lands on the
    // ring, never punches through the core to the far side).
    expect(minX).toBeGreaterThan(0);
  });

  it("caps per-tick acceleration at A_MAX", () => {
    const nodes = [node({ x: 100000 })];
    const force = makeForce([sink("a", 0)], () => 1, () => ["node-a"]);
    force.initialize?.(nodes);
    force(1);
    // alphaScale at alpha=1 is 1; |Δv| must be ≤ 80 no matter the error
    expect(Math.abs(nodes[0]!.vx)).toBeLessThanOrEqual(80 + 1e-9);
  });
});

describe("rim extrusion (SK1)", () => {
  // Sink "a" at x=0, R=100. "member" is captured (w=0.8); "stray" is not (w=0).
  const twoNodes = () => [
    node({ id: "member", x: 500 }),
    node({ id: "stray", x: 40 }),                     // starts INSIDE the disc
  ];
  const influence = (nodeId: string) => (nodeId === "member" ? 0.8 : 0);

  it("expels an uninfluenced node from inside the disc to the rim halo", () => {
    const nodes = twoNodes();
    const force = makeForce([sink("a", 0)], influence, () => ["member"]);
    force.initialize?.(nodes);
    settle(force, nodes, 800);
    const stray = nodes[1]!;
    // parks OUTSIDE the rim (R=100), near RIM_MARGIN·R = 110
    expect(Math.abs(stray.x)).toBeGreaterThan(100);
    expect(Math.abs(stray.x)).toBeLessThan(135);
  });

  it("does not touch uninfluenced nodes already outside the disc", () => {
    const nodes = [node({ id: "member", x: 500 }), node({ id: "far", x: 250 })];
    const force = makeForce([sink("a", 0)], influence, () => ["member"]);
    force.initialize?.(nodes);
    force(1);
    expect(nodes[1]!.vx).toBe(0);
  });

  it("async gate: a sink with zero members extrudes nothing", () => {
    const nodes = [node({ id: "stray", x: 40 })];
    const force = makeForce([sink("a", 0)], () => 0, () => []);
    force.initialize?.(nodes);
    force(1);
    expect(nodes[0]!.vx).toBe(0);
  });

  it("capture regression: members still park on their similarity ring", () => {
    const nodes = twoNodes();
    const force = makeForce([sink("a", 0)], influence, () => ["member"]);
    force.initialize?.(nodes);
    settle(force, nodes, 800);
    // w=0.8 → target ring 100·(1−0.8)² = 4 → clamped to core exclusion 8
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(30);
  });

  it("Venn composition: captured by B, not A → parks at A's rim inside B", () => {
    // A at x=0, B at x=150 (overlapping discs, both R=100). Node starts in the lens.
    const nodes = [node({ id: "bOnly", x: 60 })];
    const force = makeForce(
      [sink("a", 0), sink("b", 150)],
      (_n, sinkId) => (sinkId === "b" ? 0.6 : 0),
      (sinkId) => (sinkId === "b" ? ["bOnly"] : []),
    );
    force.initialize?.(nodes);
    settle(force, nodes, 1200);
    const x = nodes[0]!.x;
    expect(x).toBeGreaterThan(100);        // outside A (dist from x=0 > R)
    expect(Math.abs(x - 150)).toBeLessThan(100); // still inside B
  });

  it("extrusion respects pinned nodes", () => {
    const pinned = node({ id: "stray", x: 40 }) as TestNode & { fx?: number };
    pinned.fx = 40;
    const force = makeForce([sink("a", 0)], () => 0, () => ["someone-else"]);
    force.initialize?.([pinned as TestNode, node({ id: "someone-else", x: 500 })]);
    force(1);
    expect(pinned.vx).toBe(0);
  });

  it("extrusion Δv is capped at A_MAX", () => {
    // Node at the exact center: maximum penetration
    const nodes = [node({ id: "stray", x: 0.5 }), node({ id: "m", x: 500 })];
    const force = makeForce([sink("a", 0)], (id) => (id === "m" ? 1 : 0), () => ["m"]);
    force.initialize?.(nodes);
    force(1);
    expect(Math.abs(nodes[0]!.vx)).toBeLessThanOrEqual(80 + 1e-9);
  });
});

describe("multi-sink overshoot (SK4)", () => {
  it("a far-side approach never punches through the shared centroid", () => {
    // Sinks at x=0 and x=300, equal w=0.8 → centroid x=150. A node launched from far
    // +x must not carry accumulated inward velocity past the centroid to the far side.
    const nodes = [node({ id: "shared", x: 1500 })];
    const force = makeForce([sink("a", 0), sink("b", 300)], () => 0.8, () => ["shared"]);
    force.initialize?.(nodes);
    let minX = Infinity;
    for (let i = 0; i < 1000; i++) {
      force(1);
      nodes[0]!.x += nodes[0]!.vx;
      nodes[0]!.vx *= 0.95;
      minX = Math.min(minX, nodes[0]!.x);
    }
    expect(minX).toBeGreaterThan(60);
  });
});

describe("signed continuous law (SK2)", () => {
  it("w = -1 (total mismatch) inside the disc is evicted decisively to the rim halo", () => {
    const nodes = [node({ id: "rej", x: 40 })];
    const force = makeForce([sink("a", 0)], () => -1, () => []);
    force.initialize?.(nodes);
    settle(force, nodes, 800);
    expect(Math.abs(nodes[0]!.x)).toBeGreaterThan(100); // outside the rim
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(125); // near RIM_MARGIN·R = 110
  });

  it("w = -0.05 (barely missed) drifts out gently and parks just outside the rim", () => {
    const nodes = [node({ id: "near", x: 40 })];
    const force = makeForce([sink("a", 0)], () => -0.05, () => []);
    force.initialize?.(nodes);
    settle(force, nodes, 1500); // gentle gain → slower
    expect(Math.abs(nodes[0]!.x)).toBeGreaterThan(100);
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(135);
  });

  it("threshold isoline: w just above vs just below the rim park close on either side, no teleport", () => {
    // Both start at x=40 INSIDE the disc so each force can act; only the sign differs.
    // w = +0.05 → captured, parks just INSIDE the rim (~R·(1−0.05)² ≈ 90).
    const posNodes = [node({ id: "n", x: 40 })];
    const pos = makeForce([sink("a", 0)], () => 0.05, () => ["n"]);
    pos.initialize?.(posNodes);
    settle(pos, posNodes, 1500);
    const posX = Math.abs(posNodes[0]!.x);

    // w = −0.05 → rejected, parks just OUTSIDE the rim (~RIM_MARGIN·R = 110).
    const negNodes = [node({ id: "n", x: 40 })];
    const neg = makeForce([sink("a", 0)], () => -0.05, () => []);
    neg.initialize?.(negNodes);
    settle(neg, negNodes, 1500);
    const negX = Math.abs(negNodes[0]!.x);

    expect(posX).toBeLessThan(100); // inside
    expect(negX).toBeGreaterThan(100); // outside
    // Continuity across the rim: the two rest radii sit within 0.35·R of each other,
    // i.e. a threshold sweep slides the node across the boundary, never teleports it.
    expect(Math.abs(negX - posX)).toBeLessThan(35);
  });

  it("w = 0 (unscored) with members present is still evicted at the SK1 fixed gain", () => {
    const nodes = [node({ id: "stray", x: 40 }), node({ id: "member", x: 500 })];
    const force = makeForce(
      [sink("a", 0)],
      (id) => (id === "member" ? 0.8 : 0),
      () => ["member"],
    );
    force.initialize?.(nodes);
    settle(force, nodes, 1000);
    expect(Math.abs(nodes[0]!.x)).toBeGreaterThan(100);
    expect(Math.abs(nodes[0]!.x)).toBeLessThan(135);
  });
});

describe("oblique projection frame (PF3): no residual normal pull", () => {
  // A plane tilted 30° about the world X axis. Normal = +Z rotated by that tilt.
  const theta = Math.PI / 6;
  const OBLIQUE: SemanticShellFrame = {
    normal: { x: 0, y: -Math.sin(theta), z: Math.cos(theta) },
    origin: { x: 0, y: 0, z: 0 },
  };
  // A unit direction lying IN the tilted plane (world +Y rotated by the tilt).
  const inPlane = { x: 0, y: Math.cos(theta), z: Math.sin(theta) };

  const project = (
    p: { x: number; y: number; z: number },
    n: { x: number; y: number; z: number },
    o: { x: number; y: number; z: number },
  ) => {
    const d = n.x * (p.x - o.x) + n.y * (p.y - o.y) + n.z * (p.z - o.z);
    return { x: p.x - d * n.x, y: p.y - d * n.y, z: p.z - d * n.z };
  };
  const normalDist = (p: { x: number; y: number; z: number }) =>
    Math.abs(OBLIQUE.normal.x * p.x + OBLIQUE.normal.y * p.y + OBLIQUE.normal.z * p.z);

  it("a node on the tilted plane is pulled toward the projected sink center and never leaves the plane", () => {
    // Sink deliberately OFF the tilted plane so target projection is load-bearing:
    // an unprojected target would inject a normal-direction pull and lift the node
    // off the plane. Its projection is the in-plane center the node must approach.
    const rawSink = { x: 0, y: 0, z: 400 };
    const center = project(rawSink, OBLIQUE.normal, OBLIQUE.origin);

    // Node starts ON the plane, 500 units from the projected center along an
    // in-plane direction (genuinely tilted, nonzero z).
    const start = {
      x: center.x + 500 * inPlane.x,
      y: center.y + 500 * inPlane.y,
      z: center.z + 500 * inPlane.z,
    };
    const nodes = [node({ id: "n", ...start })];

    const force = createSemanticShellFieldForce<TestNode>({
      sinks: [{ id: "a", position: rawSink, shell: { radius01: 0.5 } }],
      getNodeId: (n) => n.id,
      getNodeInfluenceSigned: () => 1,
      getNodesInfluencedBySink: () => ["n"],
      frame: OBLIQUE,
      mapping: { radiusMin: 100, radiusMax: 100 },
    });
    force.initialize?.(nodes);

    // Drive the VELOCITY pass only (no plane constraint composed): the frame-aware
    // force must generate no normal-direction pull on an already-coplanar node, so
    // the node stays on the plane on its own.
    let maxNormalDrift = 0;
    for (let i = 0; i < 500; i += 1) {
      force(1);
      const n0 = nodes[0]!;
      n0.x += n0.vx; n0.y += n0.vy; n0.z += n0.vz;
      n0.vx *= 0.9; n0.vy *= 0.9; n0.vz *= 0.9;
      maxNormalDrift = Math.max(maxNormalDrift, normalDist(n0));
    }

    // No residual normal pull: the node never drifted off the tilted plane…
    expect(maxNormalDrift).toBeLessThan(1e-6);
    // …and it was pulled in-plane toward the projected center (from 500 → the ring).
    const finalInPlane = Math.hypot(
      nodes[0]!.x - center.x,
      nodes[0]!.y - center.y,
      nodes[0]!.z - center.z,
    );
    expect(finalInPlane).toBeLessThan(40);
  });
});
