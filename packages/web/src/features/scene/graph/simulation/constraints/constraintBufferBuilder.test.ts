import { describe, expect, it } from "vitest";

import { buildConstraintBuffer } from "./constraintBufferBuilder";
import { createConstraintInputSet } from "./constraintInputSet";

import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import {
  HELD_CONSTRAINT_FLAG,
  NODE_STRIDE,
  createSimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";

const node = (id: string, position: { x: number; y: number; z: number }): SimulationNode =>
  ({ id, label: id, ...position }) as SimulationNode;

describe("buildConstraintBuffer", () => {
  it("writes dragged, collapsed, preserved, pinned, and constraint-pinned nodes from plain inputs", () => {
    const layout = createSimulationBufferLayout({
      nodes: [
        node("dragged", { x: 0, y: 0, z: 0 }),
        node("collapsed", { x: 10, y: 20, z: 30 }),
        node("preserved", { x: 40, y: 50, z: 60 }),
        node("pinned", { x: 70, y: 80, z: 90 }),
        node("pinned-node", { x: 130, y: 140, z: 150 }),
        node("free", { x: 100, y: 110, z: 120 }),
      ],
      links: [],
      generation: 1,
      dimensionality: 3,
    });
    const fixed = new Float32Array(layout.nodeCount * NODE_STRIDE);

    const result = buildConstraintBuffer({
      layout,
      fixed,
      input: createConstraintInputSet({
        draggedNodeIds: new Set(["dragged"]),
        dragPositions: new Map([["dragged", { x: 1, y: 2, z: 3 }]]),
        collapsedNodeIds: new Set(["collapsed"]),
        pinnedNodeIds: new Set(["pinned-node"]),
        constraintContributions: [
          { preserveFixedNodeIds: new Set(["preserved"]) },
          { pinToCurrentPositionNodeIds: new Set(["pinned"]) },
        ],
      }),
      dimensionality: 3,
    });

    expect(result.fixed).toBe(fixed);
    expect(Array.from(fixed.slice(0, 4))).toEqual([1, 2, 3, 1]);
    expect(Array.from(fixed.slice(NODE_STRIDE, NODE_STRIDE + 4))).toEqual([10, 20, 30, 1]);
    expect(Array.from(fixed.slice(NODE_STRIDE * 2, NODE_STRIDE * 2 + 4))).toEqual([40, 50, 60, 1]);
    expect(Array.from(fixed.slice(NODE_STRIDE * 3, NODE_STRIDE * 3 + 4))).toEqual([70, 80, 90, 1]);
    expect(Array.from(fixed.slice(NODE_STRIDE * 4, NODE_STRIDE * 4 + 4))).toEqual([130, 140, 150, 1]);
    expect(Number.isNaN(fixed[NODE_STRIDE * 5])).toBe(true);
    expect(fixed[NODE_STRIDE * 5 + 3]).toBe(0);
    expect(result.collapsedNodeIds).toEqual(new Set(["collapsed"]));
    expect(result.validNodeIds).toEqual(new Set(["dragged", "collapsed", "preserved", "pinned", "pinned-node", "free"]));
  });

  // Pins are honored in every dimensionality: the plane constraint skips pinned
  // nodes, so a fixed node keeps its z exactly where it's pinned.
  it("pins fixed z at the drag position in 2D layouts", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("dragged", { x: 0, y: 0, z: 99 })],
      links: [],
      generation: 1,
      dimensionality: 2,
    });
    const fixed = new Float32Array(layout.nodeCount * NODE_STRIDE);

    buildConstraintBuffer({
      layout,
      fixed,
      input: createConstraintInputSet({
        draggedNodeIds: new Set(["dragged"]),
        dragPositions: new Map([["dragged", { x: 1, y: 2, z: 3 }]]),
        collapsedNodeIds: new Set(),
        constraintContributions: [],
      }),
      dimensionality: 2,
    });

    expect(fixed[0]).toBe(1);
    expect(fixed[1]).toBe(2);
    expect(fixed[2]).toBe(3);
    expect(fixed[3]).toBe(1);
  });

  it("marks a held node (#109) without pinning it, unless a drag or a pin already fixes it", () => {
    const layout = createSimulationBufferLayout({
      nodes: [
        node("held", { x: 5, y: 6, z: 7 }),
        node("held-dragged", { x: 0, y: 0, z: 0 }),
        node("held-pinned", { x: 70, y: 80, z: 90 }),
      ],
      links: [],
      generation: 1,
      dimensionality: 3,
    });
    const fixed = new Float32Array(layout.nodeCount * NODE_STRIDE);

    buildConstraintBuffer({
      layout,
      fixed,
      input: createConstraintInputSet({
        draggedNodeIds: new Set(["held-dragged"]),
        dragPositions: new Map([["held-dragged", { x: 1, y: 2, z: 3 }]]),
        collapsedNodeIds: new Set(),
        pinnedNodeIds: new Set(["held-pinned"]),
        heldNodeIds: new Set(["held", "held-dragged", "held-pinned"]),
        constraintContributions: [],
      }),
      dimensionality: 3,
    });

    expect(fixed.slice(0, 3).every(Number.isNaN)).toBe(true);
    expect(fixed[3]).toBe(HELD_CONSTRAINT_FLAG);
    expect(Array.from(fixed.slice(NODE_STRIDE, NODE_STRIDE + 4))).toEqual([1, 2, 3, 1]);
    expect(Array.from(fixed.slice(NODE_STRIDE * 2, NODE_STRIDE * 2 + 4))).toEqual([70, 80, 90, 1]);
  });
});
