import { describe, expect, it, vi } from "vitest";

import { createWorkerForceRegistry } from "../workerRegistry";

import { D3SimulationAdapter } from "./d3SimulationAdapter";


import {
  HELD_CONSTRAINT_FLAG,
  type TransferableSimulationLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { PLANE_CONSTRAINT_SETTLE_MS } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import type {
  WorkerProjectionFrame,
  WorkerReheat,
  WorkerRuntimeData,
} from "@/features/scene/graph/simulation/worker/workerMessages";

const NODE_STRIDE = 4;

const layoutOf = (
  nodeIds: string[],
  velocities?: number[][],
  positions?: number[][],
): TransferableSimulationLayout => {
  const n = nodeIds.length;
  const fixed = new Float32Array(n * NODE_STRIDE);
  fixed.fill(Number.NaN);
  const velocityBuffer = new Float32Array(n * NODE_STRIDE);
  (velocities ?? []).forEach((v, i) => {
    velocityBuffer[i * NODE_STRIDE] = v[0] ?? 0;
    velocityBuffer[i * NODE_STRIDE + 1] = v[1] ?? 0;
    velocityBuffer[i * NODE_STRIDE + 2] = v[2] ?? 0;
  });
  const positionBuffer = new Float32Array(n * NODE_STRIDE);
  (positions ?? []).forEach((p, i) => {
    positionBuffer[i * NODE_STRIDE] = p[0] ?? 0;
    positionBuffer[i * NODE_STRIDE + 1] = p[1] ?? 0;
    positionBuffer[i * NODE_STRIDE + 2] = p[2] ?? 0;
  });
  return {
    nodeCount: n,
    linkCount: 0,
    generation: 1,
    nodeIds,
    positions: positionBuffer,
    velocities: velocityBuffer,
    fixed,
    nodeMeta: new Float32Array(n * NODE_STRIDE),
    links: new Uint32Array(0),
  };
};

describe("kinematic continuity (PX3)", () => {
  it("initialize seeds alpha and alphaTarget from the init payload", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layoutOf(["a"]), 3, { alpha: 0.2, alphaTarget: 0.1 });
    expect(adapter.alpha()).toBeCloseTo(0.2, 5);
    expect(adapter.alphaTarget()).toBeCloseTo(0.1, 5);
  });

  it("writeVelocities mirrors the layout velocities back out", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layoutOf(["a", "b"], [[1, 2, 3], [-4, 0, 0.5]]), 3, {
      alpha: 0,
      alphaTarget: 0,
    });
    const target = new Float32Array(2 * NODE_STRIDE);
    adapter.writeVelocities(target);
    expect(target[0]).toBeCloseTo(1, 5);
    expect(target[1]).toBeCloseTo(2, 5);
    expect(target[2]).toBeCloseTo(3, 5);
    expect(target[NODE_STRIDE]).toBeCloseTo(-4, 5);
  });
});

const quietReheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

const runtimeWithNodeMask = (mask: number[]): WorkerRuntimeData => ({
  dimensionality: 3,
  nodeScales: new Float32Array(mask.length * 4),
  clusterTargets: new Float32Array(mask.length * 4),
  semanticInfluences: {},
  nodeActiveStates: Uint8Array.from(mask),
});

const WORLD_XY_FRAME = (epoch: number): WorkerProjectionFrame => ({
  normal: [0, 0, 1],
  origin: [0, 0, 0],
  epoch,
});

const runtimeWithFrame = (
  nodeCount: number,
  frame: WorkerProjectionFrame | null,
): WorkerRuntimeData => ({
  dimensionality: frame ? 2 : 3,
  nodeScales: new Float32Array(nodeCount * NODE_STRIDE),
  clusterTargets: new Float32Array(nodeCount * NODE_STRIDE),
  semanticInfluences: {},
  projectionFrame: frame,
});

const readZ = (adapter: D3SimulationAdapter, nodeCount: number): number[] => {
  const out = new Float32Array(nodeCount * NODE_STRIDE);
  adapter.writePositions(out);
  return Array.from({ length: nodeCount }, (_, i) => out[i * NODE_STRIDE + 2]);
};

describe("depth memory across the 2D→3D round trip (PF4)", () => {
  const registry = createWorkerForceRegistry();
  const plan = (runtime: WorkerRuntimeData, sig: string) => ({
    specs: [],
    runtime,
    registry,
    runtimeSignature: sig,
    topologyGeneration: 1,
    reheat: quietReheat,
  });

  it("captures pre-flatten depth on activation and restores it on 3D re-entry, bridging the rebuild", () => {
    const adapter = new D3SimulationAdapter();
    // 3D layout: two nodes at z=5 and z=-3 (the activation-rebuild seeds 3D).
    adapter.initialize(layoutOf(["a", "b"], undefined, [[1, 2, 5], [0, 0, -3]]), 3, {
      alpha: 0,
      alphaTarget: 0,
    });

    // Activation (frame becomes active) → snapshot un-flattened depth.
    adapter.applyForcePlan(plan(runtimeWithFrame(2, WORLD_XY_FRAME(1)), "sig-2d"));

    // The 2D episode + the deactivation rebuild seed from FLATTENED positions:
    // simulate by re-initializing at z=0 (dispose runs, resetting projectionNormal
    // (the depth map must survive that to fire the restore below).
    adapter.initialize(layoutOf(["a", "b"], undefined, [[1, 2, 0], [0, 0, 0]]), 3, {
      alpha: 0,
      alphaTarget: 0,
    });
    expect(readZ(adapter, 2)).toEqual([0, 0]);

    // Deactivation (frame removed) → restore remembered depth + warm.
    adapter.applyForcePlan(plan(runtimeWithFrame(2, null), "sig-3d"));

    const z = readZ(adapter, 2);
    expect(z[0]).toBeCloseTo(5, 5);
    expect(z[1]).toBeCloseTo(-3, 5);
    // Warmed for settling (one-shot alpha kick).
    expect(adapter.alpha()).toBeGreaterThanOrEqual(1);
  });

  it("leaves 3D untouched when no frame was ever active (no spurious restore)", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layoutOf(["a"], undefined, [[0, 0, 7]]), 3, { alpha: 0, alphaTarget: 0 });
    adapter.applyForcePlan(plan(runtimeWithFrame(1, null), "sig-3d"));
    expect(readZ(adapter, 1)[0]).toBeCloseTo(7, 5);
    // No warm kick from a no-op deactivation.
    expect(adapter.alpha()).toBeCloseTo(0, 5);
  });

  it("does NOT re-capture on a same-frame re-apply while flat (memory is not clobbered)", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layoutOf(["a"], undefined, [[0, 0, 8]]), 3, { alpha: 0, alphaTarget: 0 });
    // Activation → capture depth=8.
    adapter.applyForcePlan(plan(runtimeWithFrame(1, WORLD_XY_FRAME(1)), "sig-2d-a"));
    // A rebuild WHILE STILL IN 2D seeds flattened positions, then re-applies the
    // SAME frame. If this re-captured, it would snapshot z≈0 and lose the memory.
    adapter.initialize(layoutOf(["a"], undefined, [[0, 0, 0]]), 3, { alpha: 0, alphaTarget: 0 });
    adapter.applyForcePlan(plan(runtimeWithFrame(1, WORLD_XY_FRAME(1)), "sig-2d-b"));
    // Now re-enter 3D (rebuild seeds flat) → restore must still return z=8.
    adapter.initialize(layoutOf(["a"], undefined, [[0, 0, 0]]), 3, { alpha: 0, alphaTarget: 0 });
    adapter.applyForcePlan(plan(runtimeWithFrame(1, null), "sig-3d"));
    expect(readZ(adapter, 1)[0]).toBeCloseTo(8, 5);
  });

  it("a node added while flat has no memory and stays in-plane on re-entry", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layoutOf(["a"], undefined, [[0, 0, 5]]), 3, { alpha: 0, alphaTarget: 0 });
    // Activate with only "a" present → only "a" is remembered.
    adapter.applyForcePlan(plan(runtimeWithFrame(1, WORLD_XY_FRAME(1)), "sig-2d"));
    // Re-enter 3D with a NEW node "b" added while flat (both flattened to z=0).
    adapter.initialize(layoutOf(["a", "b"], undefined, [[0, 0, 0], [3, 4, 0]]), 3, {
      alpha: 0,
      alphaTarget: 0,
    });
    adapter.applyForcePlan(plan(runtimeWithFrame(2, null), "sig-3d"));
    const z = readZ(adapter, 2);
    expect(z[0]).toBeCloseTo(5, 5); // remembered
    expect(z[1]).toBeCloseTo(0, 5); // untouched → re-inflates from 0
  });
});

const runtimeMaskFrame = (
  mask: number[],
  frame: WorkerProjectionFrame | null,
): WorkerRuntimeData => ({
  dimensionality: frame ? 2 : 3,
  nodeScales: new Float32Array(mask.length * NODE_STRIDE),
  clusterTargets: new Float32Array(mask.length * NODE_STRIDE),
  semanticInfluences: {},
  nodeActiveStates: Uint8Array.from(mask),
  projectionFrame: frame,
});

describe("plane projection flattens ALL nodes, not just the active subset (SEAM-1, PF6)", () => {
  const registry = createWorkerForceRegistry();
  const OBLIQUE = (epoch: number): WorkerProjectionFrame => {
    const inv = 1 / Math.SQRT2;
    return { normal: [inv, 0, inv], origin: [0, 0, 0], epoch };
  };
  const plan = (runtime: WorkerRuntimeData, sig: string) => ({
    specs: [],
    runtime,
    registry,
    runtimeSignature: sig,
    topologyGeneration: 1,
    reheat: quietReheat,
  });

  it("flattens an INACTIVE node onto an oblique plane while skipping a pinned node", () => {
    const nowSpy = vi.spyOn(performance, "now");
    try {
      // a = active, b = inactive (masked out), c = active-but-pinned. All start
      // off the oblique plane (normal ∝ (1,0,1), through the origin).
      const layout = layoutOf(
        ["a", "b", "c"],
        undefined,
        [[4, 0, 0], [0, 0, 6], [2, 0, 8]],
      );
      // Pin c to its position so the constraint must skip it.
      layout.fixed[2 * NODE_STRIDE] = 2;
      layout.fixed[2 * NODE_STRIDE + 1] = 0;
      layout.fixed[2 * NODE_STRIDE + 2] = 8;

      nowSpy.mockReturnValue(1000); // clock at frame activation
      const adapter = new D3SimulationAdapter();
      adapter.initialize(layout, 3, { alpha: 0, alphaTarget: 0 });
      // Activate the oblique frame while masking OUT b (inactive).
      adapter.applyForcePlan(plan(runtimeMaskFrame([1, 0, 1], OBLIQUE(1)), "sig"));
      expect(adapter.activeNodeIds()).toEqual(["a", "c"]); // b is not simulated

      // Advance past the settle window → hard projection (decay = 1).
      nowSpy.mockReturnValue(1000 + PLANE_CONSTRAINT_SETTLE_MS + 1);
      adapter.tick();

      const out = new Float32Array(3 * NODE_STRIDE);
      adapter.writePositions(out);
      const normalOffset = (i: number) =>
        (out[i * NODE_STRIDE] + out[i * NODE_STRIDE + 2]) / Math.SQRT2;

      // Active a lands on the plane.
      expect(normalOffset(0)).toBeCloseTo(0, 5);
      // Inactive b also lands on the plane (flattens all nodes, not just active ones).
      expect(normalOffset(1)).toBeCloseTo(0, 5);
      // Pinned c is untouched by the constraint (still off-plane).
      expect(out[2 * NODE_STRIDE]).toBeCloseTo(2, 5);
      expect(out[2 * NODE_STRIDE + 2]).toBeCloseTo(8, 5);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("world-XY frame flattens both active and inactive nodes to z=0 (equivalence)", () => {
    const nowSpy = vi.spyOn(performance, "now");
    try {
      const layout = layoutOf(["a", "b"], undefined, [[1, 2, 5], [3, 4, -7]]);
      nowSpy.mockReturnValue(1000);
      const adapter = new D3SimulationAdapter();
      adapter.initialize(layout, 3, { alpha: 0, alphaTarget: 0 });
      // b is inactive; the world-XY frame must still flatten it.
      adapter.applyForcePlan(plan(runtimeMaskFrame([1, 0], WORLD_XY_FRAME(1)), "sig"));
      nowSpy.mockReturnValue(1000 + PLANE_CONSTRAINT_SETTLE_MS + 1);
      adapter.tick();

      const out = new Float32Array(2 * NODE_STRIDE);
      adapter.writePositions(out);
      // z zeroed for both; x/y untouched, identical to the old world-XY zeroing.
      expect(out[2]).toBeCloseTo(0, 5); // active a
      expect(out[NODE_STRIDE + 2]).toBeCloseTo(0, 5); // inactive b
      expect(out[0]).toBeCloseTo(1, 5);
      expect(out[1]).toBeCloseTo(2, 5);
      expect(out[NODE_STRIDE]).toBeCloseTo(3, 5);
      expect(out[NODE_STRIDE + 1]).toBeCloseTo(4, 5);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("active-node set diffing (PX5)", () => {
  it("equal-count mask swap refreshes the simulated node set", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layoutOf(["a", "b", "c", "d"]), 3, { alpha: 0, alphaTarget: 0 });
    const registry = createWorkerForceRegistry();

    adapter.applyForcePlan({
      specs: [],
      runtime: runtimeWithNodeMask([1, 1, 0, 0]),
      registry,
      runtimeSignature: "sig-1",
      topologyGeneration: 1,
      reheat: quietReheat,
    });
    expect(adapter.activeNodeIds()).toEqual(["a", "b"]);

    adapter.applyForcePlan({
      specs: [],
      runtime: runtimeWithNodeMask([0, 0, 1, 1]),
      registry,
      runtimeSignature: "sig-2",
      topologyGeneration: 1,
      reheat: quietReheat,
    });
    expect(adapter.activeNodeIds()).toEqual(["c", "d"]);
  });
});

describe("local drag heat and release impulse (#67)", () => {
  const registry = createWorkerForceRegistry();
  const REST = 50;
  // Chain a-b-c-d-e-f at rest length, plus a separate, slightly squeezed pair
  // g-h far away (it moves on its own, whatever the drag does).
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const chainLayout = (): TransferableSimulationLayout => {
    const layout = layoutOf(
      ids,
      undefined,
      [
        [0, 0, 0],
        [REST, 0, 0],
        [2 * REST, 0, 0],
        [3 * REST, 0, 0],
        [4 * REST, 0, 0],
        [5 * REST, 0, 0],
        [5_000, 0, 0],
        [5_000 + REST * 0.5, 0, 0],
      ],
    );
    return {
      ...layout,
      linkCount: 6,
      links: Uint32Array.from([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 6, 7]),
    };
  };
  const linkPlan = (runtime: WorkerRuntimeData) => ({
    specs: [
      {
        id: "link",
        type: "d3/link",
        enabled: true,
        executionTarget: "workerD3Adapter" as const,
        params: { strength: 1, distance: REST },
      },
    ],
    runtime,
    registry,
    runtimeSignature: "chain",
    topologyGeneration: 1,
    reheat: quietReheat,
  });
  const runtime: WorkerRuntimeData = {
    dimensionality: 3,
    nodeScales: new Float32Array(ids.length).fill(1),
    clusterTargets: new Float32Array(ids.length * NODE_STRIDE),
    semanticInfluences: {},
  };

  /** Drags `a` 100 units left at a low global alpha, optionally heated locally. */
  const dragA = (heated: boolean) => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(chainLayout(), 3, { alpha: 0.05, alphaTarget: 0.05 });
    adapter.applyForcePlan(linkPlan(runtime));
    const fixed = new Float32Array(ids.length * NODE_STRIDE).fill(Number.NaN);
    fixed[0] = -100;
    fixed[1] = 0;
    fixed[2] = 0;
    adapter.applyConstraints(fixed);
    if (heated) adapter.setLocalHeatSources([0]);
    adapter.tick(10);
    const out = new Float32Array(ids.length * NODE_STRIDE);
    adapter.writePositions(out);
    return out;
  };

  it("the dragged node's neighbours follow as if hot, while the global alpha stays low", () => {
    const cold = dragA(false);
    const hot = dragA(true);
    const moved = (positions: Float32Array, index: number, from: number) =>
      from - positions[index * NODE_STRIDE];
    // b (one link away) follows much further when locally heated.
    expect(moved(hot, 1, REST)).toBeGreaterThan(3 * moved(cold, 1, REST));
  });

  it("nodes outside the drag's neighbourhood move exactly as they would without it", () => {
    const cold = dragA(false);
    const hot = dragA(true);
    for (const index of [6, 7]) {
      expect(hot[index * NODE_STRIDE]).toBe(cold[index * NODE_STRIDE]);
    }
  });

  it("a masked-out (inactive) node near the drag is not moved by the heat pass", () => {
    const adapter = new D3SimulationAdapter();
    const layout = chainLayout();
    layout.velocities[1 * NODE_STRIDE] = 3; // b carries some velocity in
    adapter.initialize(layout, 3, { alpha: 0.05, alphaTarget: 0.05 });
    // b is inactive: d3 never ticks it, so there is no force step to rescale.
    adapter.applyForcePlan(
      linkPlan({ ...runtime, nodeActiveStates: Uint8Array.from([1, 0, 1, 1, 1, 1, 1, 1]) }),
    );
    adapter.setLocalHeatSources([0]);
    adapter.tick(10);
    const out = new Float32Array(ids.length * NODE_STRIDE);
    adapter.writePositions(out);
    expect(out[1 * NODE_STRIDE]).toBe(REST);
  });

  it("released heat cools off over time and then switches off", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(chainLayout(), 3, { alpha: 0.05, alphaTarget: 0 });
    adapter.applyForcePlan(linkPlan(runtime));
    adapter.setLocalHeatSources([0]);
    expect(adapter.hasLocalHeat()).toBe(true);

    adapter.setLocalHeatSources([]);
    adapter.tick(5);
    expect(adapter.hasLocalHeat()).toBe(true);
    adapter.tick(300);
    expect(adapter.hasLocalHeat()).toBe(false);
  });

  it("a new topology drops any local heat", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(chainLayout(), 3, { alpha: 0.05, alphaTarget: 0 });
    adapter.setLocalHeatSources([0]);
    adapter.initialize(chainLayout(), 3, { alpha: 0.05, alphaTarget: 0 });
    expect(adapter.hasLocalHeat()).toBe(false);
  });

  it("an impulse gives a released node its velocity (inertia)", () => {
    const adapter = new D3SimulationAdapter();
    adapter.initialize(chainLayout(), 3, { alpha: 0, alphaTarget: 0 });
    adapter.applyImpulse([6], [8, 0, 0]);

    const velocities = new Float32Array(ids.length * NODE_STRIDE);
    adapter.writeVelocities(velocities);
    expect(velocities[6 * NODE_STRIDE]).toBe(8);

    adapter.tick(1);
    const positions = new Float32Array(ids.length * NODE_STRIDE);
    adapter.writePositions(positions);
    expect(positions[6 * NODE_STRIDE]).toBeGreaterThan(5_000);
  });

  /** The chain with `a` let go 100 units left of its rest spot, held (#109) in the layout itself. */
  const heldChain = () => {
    const layout = chainLayout();
    layout.positions[0] = -100;
    layout.fixed[3] = HELD_CONSTRAINT_FLAG;
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layout, 3, { alpha: 0.3, alphaTarget: 0 });
    adapter.applyForcePlan(linkPlan(runtime));
    return adapter;
  };
  const xOf = (adapter: D3SimulationAdapter, index: number) => {
    const positions = new Float32Array(ids.length * NODE_STRIDE);
    adapter.writePositions(positions);
    return positions[index * NODE_STRIDE];
  };

  it("a held node rests where it was let go, however hard its links pull (#109)", () => {
    const adapter = heldChain();
    adapter.tick(120);
    expect(xOf(adapter, 0)).toBe(-100);
    // Its neighbour is pulled to it instead.
    expect(xOf(adapter, 1)).toBeLessThan(REST - 10);
  });

  it("a flicked held node glides on its own momentum, then rests where the glide ends", () => {
    const adapter = heldChain();
    adapter.applyImpulse([0], [8, 0, 0]);
    adapter.tick(120);
    // d3 keeps 60% of the velocity each tick: 8 × 0.6 / 0.4 = 12 units, links or not.
    expect(xOf(adapter, 0)).toBeCloseTo(-88, 3);
  });

  it("constraints without the hold free the node again", () => {
    const adapter = heldChain();
    const fixed = new Float32Array(ids.length * NODE_STRIDE).fill(Number.NaN);
    for (let i = 0; i < ids.length; i += 1) fixed[i * NODE_STRIDE + 3] = 0;
    adapter.applyConstraints(fixed);
    adapter.tick(60);
    expect(xOf(adapter, 0)).toBeGreaterThan(-90);
  });
});
