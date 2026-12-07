import { describe, expect, it } from "vitest";

import {
  FIXED_FREE_VALUE,
  NODE_STRIDE,
  createSimulationBufferLayout,
} from "./simulationBuffers";
import { SimulationRuntimeBufferSet } from "./simulationRuntimeBuffers";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { buildConstraintBuffer } from "@/features/scene/graph/simulation/constraints/constraintBufferBuilder";
import { createConstraintInputSet } from "@/features/scene/graph/simulation/constraints/constraintInputSet";

const node = (id: string, extra: Partial<SimulationNode> = {}): SimulationNode =>
  ({ id, ...extra }) as SimulationNode;

const link = (source: string, target: string): SimulationLink =>
  ({ source, target }) as unknown as SimulationLink;

describe("SimulationRuntimeBufferSet", () => {
  it("reuses typed arrays for the same generation and semantic sink set", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a"), node("b")],
      links: [link("a", "b")],
      generation: 1,
      dimensionality: 3,
    });
    const buffers = new SimulationRuntimeBufferSet();

    expect(buffers.ensure(layout, ["sink-a"])).toBe(true);
    const firstNodeScales = buffers.nodeScales;
    const firstClusterTargets = buffers.clusterTargets;
    const firstFixed = buffers.fixed;
    const firstSemantic = buffers.semanticInfluences["sink-a"];

    expect(buffers.ensure(layout, ["sink-a"])).toBe(false);
    expect(buffers.nodeScales).toBe(firstNodeScales);
    expect(buffers.clusterTargets).toBe(firstClusterTargets);
    expect(buffers.fixed).toBe(firstFixed);
    expect(buffers.semanticInfluences["sink-a"]).toBe(firstSemantic);
  });

  it("reallocates when node count or semantic sink set changes", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a")],
      links: [],
      generation: 1,
      dimensionality: 3,
    });
    const largerLayout = createSimulationBufferLayout({
      nodes: [node("a"), node("b")],
      links: [],
      generation: 2,
      dimensionality: 3,
    });
    const buffers = new SimulationRuntimeBufferSet();

    buffers.ensure(layout, ["sink-a"]);
    const firstNodeScales = buffers.nodeScales;

    expect(buffers.ensure(largerLayout, ["sink-a"])).toBe(true);
    expect(buffers.nodeScales).not.toBe(firstNodeScales);

    const secondNodeScales = buffers.nodeScales;
    expect(buffers.ensure(largerLayout, ["sink-a", "sink-b"])).toBe(true);
    expect(buffers.nodeScales).not.toBe(secondNodeScales);
    expect(buffers.semanticInfluences["sink-b"]).toBeInstanceOf(Float32Array);
  });

  it("refills runtime buffers in place", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a"), node("b")],
      links: [],
      generation: 1,
      dimensionality: 2,
    });
    const buffers = new SimulationRuntimeBufferSet();
    buffers.ensure(layout, ["sink-a"]);
    const nodeScales = buffers.nodeScales;
    const clusterTargets = buffers.clusterTargets;
    const semantic = buffers.semanticInfluences["sink-a"];

    const runtime = buffers.fillRuntime({
      layout,
      dimensionality: 2,
      // World-z zeroing comes from projecting the cluster target onto the frame
      // plane; the world-XY frame (n=(0,0,1), o=0) must reproduce that exactly.
      frame: { normal: { x: 0, y: 0, z: 1 }, origin: { x: 0, y: 0, z: 0 } },
      nodeScaleById: new Map([["b", 3]]),
      clusterTargetById: new Map([["a", { x: 10, y: 20, z: 30 }]]),
      semanticInfluenceBySink: new Map([
        ["sink-a", new Map([["b", 0.75]])],
      ]),
    });

    expect(runtime.nodeScales).toBe(nodeScales);
    expect(runtime.clusterTargets).toBe(clusterTargets);
    expect(runtime.semanticInfluences["sink-a"]).toBe(semantic);
    expect(Array.from(buffers.nodeScales)).toEqual([1, 3]);
    expect(buffers.clusterTargets[0]).toBe(10);
    expect(buffers.clusterTargets[1]).toBe(20);
    // World-XY projection leaves x/y untouched and zeros z, identical to before.
    expect(buffers.clusterTargets[2]).toBe(0);
    expect(buffers.semanticInfluences["sink-a"]?.[1]).toBeCloseTo(0.75);
  });

  it("projects cluster targets onto an oblique frame plane (SEAM-2)", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a")],
      links: [],
      generation: 1,
      dimensionality: 2,
    });
    const buffers = new SimulationRuntimeBufferSet();
    buffers.ensure(layout, []);

    // Oblique frame: normal (1,0,1)/√2 through the origin; projected target t' = t - d*n
    // should land with ~zero signed normal distance.
    const inv = 1 / Math.SQRT2;
    const normal = { x: inv, y: 0, z: inv };
    const origin = { x: 0, y: 0, z: 0 };

    buffers.fillRuntime({
      layout,
      dimensionality: 2,
      frame: { normal, origin },
      nodeScaleById: new Map(),
      clusterTargetById: new Map([["a", { x: 10, y: 20, z: 30 }]]),
      semanticInfluenceBySink: new Map(),
    });

    const tx = buffers.clusterTargets[0];
    const ty = buffers.clusterTargets[1];
    const tz = buffers.clusterTargets[2];
    // The projected target lies ON the plane: its signed normal distance ≈ 0.
    const normalOffset = normal.x * tx + normal.y * ty + normal.z * tz;
    expect(normalOffset).toBeCloseTo(0, 6);
    // Y is orthogonal to the normal, so it is unchanged.
    expect(ty).toBeCloseTo(20, 6);
    // Concretely: t' = (10,20,30) − 20·(1,0,1) = (-10, 20, 10).
    expect(tx).toBeCloseTo(-10, 6);
    expect(tz).toBeCloseTo(10, 6);
  });

  it("keeps the cluster target's world z when no frame is active (3D)", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a")],
      links: [],
      generation: 1,
      dimensionality: 3,
    });
    const buffers = new SimulationRuntimeBufferSet();
    buffers.ensure(layout, []);

    buffers.fillRuntime({
      layout,
      dimensionality: 3,
      frame: null,
      nodeScaleById: new Map(),
      clusterTargetById: new Map([["a", { x: 10, y: 20, z: 30 }]]),
      semanticInfluenceBySink: new Map(),
    });

    expect(buffers.clusterTargets[0]).toBe(10);
    expect(buffers.clusterTargets[1]).toBe(20);
    expect(buffers.clusterTargets[2]).toBe(30);
  });

  it("refills fixed constraints in place for drag updates", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a"), node("b")],
      links: [],
      generation: 1,
      dimensionality: 3,
    });
    const buffers = new SimulationRuntimeBufferSet();
    buffers.ensure(layout, []);
    const fixed = buffers.fixed;

    const first = buildConstraintBuffer({
      layout,
      fixed,
      input: createConstraintInputSet({
        draggedNodeIds: new Set(["a"]),
        dragPositions: new Map([["a", { x: 1, y: 2, z: 3 }]]),
        collapsedNodeIds: new Set(),
        constraintContributions: [],
      }),
      dimensionality: 3,
    });

    expect(first.fixed).toBe(fixed);
    expect(fixed[0]).toBe(1);
    expect(fixed[1]).toBe(2);
    expect(fixed[2]).toBe(3);
    expect(fixed[3]).toBe(1);

    const second = buildConstraintBuffer({
      layout,
      fixed,
      input: createConstraintInputSet({
        draggedNodeIds: new Set(["b"]),
        dragPositions: new Map([["b", { x: 4, y: 5, z: 6 }]]),
        collapsedNodeIds: new Set(),
        constraintContributions: [],
      }),
      dimensionality: 3,
    });

    expect(second.fixed).toBe(fixed);
    expect(Number.isNaN(fixed[0])).toBe(true);
    expect(fixed[3]).toBe(0);
    expect(fixed[NODE_STRIDE]).toBe(4);
    expect(fixed[NODE_STRIDE + 1]).toBe(5);
    expect(fixed[NODE_STRIDE + 2]).toBe(6);
    expect(fixed[NODE_STRIDE + 3]).toBe(1);
    expect(Number.isNaN(FIXED_FREE_VALUE)).toBe(true);
  });
});
