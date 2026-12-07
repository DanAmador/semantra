import { Object3D, Color } from "three";
import { describe, expect, it, vi } from "vitest";

import {
  SALIENCE_MIN_ORDER,
  SALIENCE_TOP_K,
  computeSalienceTargets,
} from "./useSalienceSync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { GraphologyBrain , BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import type { NodeUpdateBatch } from "@/features/scene/graph/view/Graph/Coordinator/types";
import { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { resolveNodePositionReader } from "@/features/scene/graph/view/Graph/Nodes/runtime/nodePositionReader";
import { writeNodeInstance } from "@/features/scene/graph/view/Graph/Nodes/runtime/writeNodeInstance";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

// NodeGpuPool instantiates DataTexture internally.
vi.mock("three", async () => {
  const actual = await vi.importActual<typeof import("three")>("three");
  return {
    ...actual,
    DataTexture: class MockDataTexture {
      needsUpdate = false;
      magFilter = 0;
      minFilter = 0;
      wrapS = 0;
      wrapT = 0;
      dispose() {}
    },
  };
});

/** Seed a directed star: one hub with `spokes` leaves pointing at it. */
function seedStar(brain: GraphologyBrain, spokes: number) {
  brain.mutate.addNode("hub", { id: "hub", label: "Hub", type: "Person", active: true });
  for (let i = 0; i < spokes; i += 1) {
    const spokeId = `spoke-${i}`;
    brain.mutate.addNode(spokeId, {
      id: spokeId,
      label: `Spoke ${i}`,
      type: "Person",
      active: true,
    });
    brain.mutate.addEdge(`edge-${i}`, spokeId, "hub", {
      id: `edge-${i}`,
      source: spokeId,
      target: "hub",
      type: "knows",
      active: true,
    });
  }
}

/** Run the same recompute the hook runs on structural change. */
function paintSalience(brain: GraphologyBrain) {
  const targets = computeSalienceTargets(brain);
  brain.mutate.updateEachNode(
    (id, attrs) => {
      const next = targets.get(id) ?? 0;
      const prev = attrs.salience ?? 0;
      if (Math.abs(next - prev) < 1e-6) return attrs;
      return { ...attrs, salience: next };
    },
    { attributes: ["salience"] }
  );
}

describe("useSalienceSync — computeSalienceTargets", () => {
  it("gives the hub the max salience and non-hubs 0 on a ≥20-node star", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 24); // 25 nodes total ≥ SALIENCE_MIN_ORDER
    paintSalience(brain);

    const hubSalience = brain.graph.getNodeAttribute("hub", "salience") ?? 0;
    // Rank-1 hub gets the top rank-normalized value of 1.
    expect(hubSalience).toBe(1);

    // A leaf outside the top-K gets 0.
    const outsideTopK = brain.graph.getNodeAttribute(`spoke-${23}`, "salience") ?? 0;
    expect(outsideTopK).toBe(0);

    // Hub salience is the maximum across all nodes.
    let max = 0;
    brain.graph.forEachNode((_id, attrs) => {
      max = Math.max(max, attrs.salience ?? 0);
    });
    expect(hubSalience).toBe(max);
  });

  it("paints salience 0 everywhere for a <20-node scene", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5); // 6 nodes < SALIENCE_MIN_ORDER
    expect(brain.graph.order).toBeLessThan(SALIENCE_MIN_ORDER);
    paintSalience(brain);

    brain.graph.forEachNode((_id, attrs) => {
      expect(attrs.salience ?? 0).toBe(0);
    });
  });

  it("clears salience back to 0 when a scene shrinks below the threshold", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 24);
    paintSalience(brain);
    expect(brain.graph.getNodeAttribute("hub", "salience")).toBe(1);

    // Shrink below the threshold by dropping most spokes.
    for (let i = 0; i < 22; i += 1) {
      brain.mutate.dropNode(`spoke-${i}`);
    }
    expect(brain.graph.order).toBeLessThan(SALIENCE_MIN_ORDER);
    paintSalience(brain);

    expect(brain.graph.getNodeAttribute("hub", "salience")).toBe(0);
  });

  it("does NOT recompute metrics on a paint-only mutation (topologyVersion cache holds)", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 24);

    const spy = vi.spyOn(brain, "getTopHubs");

    paintSalience(brain); // first (real) compute
    expect(spy).toHaveBeenCalledTimes(1);

    // A paint-only mutation must not bump topologyVersion → the metrics cache
    // holds → getCentrality/getTopHubs return cached results with no recompute.
    const topoBefore = brain.topologyVersion;
    brain.mutate.updateNode("spoke-0", { isDimmed: true });
    expect(brain.topologyVersion).toBe(topoBefore);

    // Painting salience itself is also a paint attribute → still no topo bump.
    paintSalience(brain);
    expect(brain.topologyVersion).toBe(topoBefore);

    spy.mockRestore();
  });

  it("caps the hub set at SALIENCE_TOP_K", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 40);
    paintSalience(brain);

    let nonZero = 0;
    brain.graph.forEachNode((_id, attrs) => {
      if ((attrs.salience ?? 0) > 0) nonZero += 1;
    });
    expect(nonZero).toBeLessThanOrEqual(SALIENCE_TOP_K);
  });
});

describe("writeNodeInstance — salience scale consumption", () => {
  const makeNode = (
    id: string,
    edgeCount: number,
    salience: number
  ): NodeObject<BrainNodeAttributes> =>
    ({ id, edgeCount, salience } as unknown as NodeObject<BrainNodeAttributes>);

  const emptyBatch = (): NodeUpdateBatch => ({
    colors: new Map(),
    opacities: new Map(),
    emissives: new Map(),
    scales: new Map(),
    labelScales: new Map(),
    needsTextureUpdate: false,
    needsMatrixUpdate: false,
    needsColorUpdate: false,
    needsLabelUpdate: false,
  });

  const style: NodeStyle = {
    opacity: 1,
    emissive: 0,
    sizeMultiplier: 1,
    labelScale: 0,
    state: "default",
  } as unknown as NodeStyle;

  /** Write a node and read back the uniform scale from its matrix. */
  function writeAndReadScale(
    node: NodeObject<BrainNodeAttributes>,
    gpuSlot: number,
    pool: NodeGpuPool,
    mesh: { setMatrixAt: ReturnType<typeof vi.fn>; setColorAt: ReturnType<typeof vi.fn> }
  ): number {
    const tempObject = new Object3D();
    const tempColor = new Color();
    writeNodeInstance({
      node,
      nodeId: String(node.id),
      gpuSlot,
      pool,
      mesh: mesh as never,
      batch: emptyBatch(),
      style,
      positionReader: resolveNodePositionReader(null, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1]), 4),
      needsMatrixUpdate: true,
      needsColorUpdate: false,
      getNodeTypeColor: () => "#ffffff",
      tempObject,
      tempColor,
    });
    // Uniform scale is on the matrix diagonal element [0].
    return (mesh.setMatrixAt.mock.calls.at(-1)![1] as { elements: number[] }).elements[0];
  }

  it("scales a max-salience hub above an equal-degree leaf (salience 0)", () => {
    const pool = new NodeGpuPool(16);
    pool.allocate("hub");
    pool.allocate("leaf");
    pool.gpuSlotToSimulationIndex[pool.getSlot("hub")!] = 0;
    pool.gpuSlotToSimulationIndex[pool.getSlot("leaf")!] = 1;

    const mesh = { setMatrixAt: vi.fn(), setColorAt: vi.fn() };

    // Equal edge counts isolate the salience contribution.
    const hubScale = writeAndReadScale(makeNode("hub", 4, 1), pool.getSlot("hub")!, pool, mesh);
    const leafScale = writeAndReadScale(makeNode("leaf", 4, 0), pool.getSlot("leaf")!, pool, mesh);

    expect(hubScale).toBeGreaterThan(leafScale);
    // salience 1 → 1.6× the salience-0 scale.
    expect(hubScale).toBeCloseTo(leafScale * 1.6, 5);
  });

  it("leaves salience-0 nodes at their pure degree scale", () => {
    const pool = new NodeGpuPool(16);
    pool.allocate("a");
    pool.gpuSlotToSimulationIndex[pool.getSlot("a")!] = 0;
    const mesh = { setMatrixAt: vi.fn(), setColorAt: vi.fn() };

    const withZero = writeAndReadScale(makeNode("a", 4, 0), pool.getSlot("a")!, pool, mesh);
    const withUndefined = writeAndReadScale(
      makeNode("a", 4, undefined as unknown as number),
      pool.getSlot("a")!,
      pool,
      mesh
    );
    expect(withZero).toBeCloseTo(withUndefined, 6);
  });
});
