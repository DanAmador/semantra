import { describe, expect, it } from "vitest";

import {
  FIXED_FREE_VALUE,
  NODE_STRIDE,
  createSimulationBufferLayout,
} from "./simulationBuffers";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";

const node = (id: string, extra: Partial<SimulationNode> = {}): SimulationNode =>
  ({ id, ...extra }) as SimulationNode;

const link = (source: string, target: string): SimulationLink =>
  ({ source, target }) as unknown as SimulationLink;

describe("simulationBuffers", () => {
  it("creates stable node indexes in projection order", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a"), node("b"), node("c")],
      links: [],
      generation: 7,
      dimensionality: 3,
    });

    expect(layout.generation).toBe(7);
    expect(layout.nodeIds).toEqual(["a", "b", "c"]);
    expect(layout.nodeIndexById.get("a")).toBe(0);
    expect(layout.nodeIndexById.get("c")).toBe(2);
    expect(layout.positions.length).toBe(3 * NODE_STRIDE);
    expect(layout.velocities.length).toBe(3 * NODE_STRIDE);
    // nodeMeta[offset + 3] carries no dimensionality flag; slot is deliberately unused (0).
    expect(layout.nodeMeta[3]).toBe(0);
  });

  it("resolves links to numeric endpoint indexes", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a"), node("b"), node("c")],
      links: [link("a", "c"), link("missing", "b"), link("b", "a")],
      generation: 1,
      dimensionality: 3,
    });

    expect(layout.linkCount).toBe(2);
    expect(Array.from(layout.links)).toEqual([0, 2, 1, 0]);
  });

  it("preserves previous kinematics by node id", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("new"), node("old")],
      links: [],
      generation: 1,
      dimensionality: 3,
      previousKinematicsByNodeId: new Map([
        ["old", { x: 10, y: 20, z: 30, vx: 1, vy: 2, vz: 3 }],
      ]),
    });

    const offset = layout.nodeIndexById.get("old")! * NODE_STRIDE;
    expect(layout.positions[offset]).toBe(10);
    expect(layout.positions[offset + 1]).toBe(20);
    expect(layout.positions[offset + 2]).toBe(30);
    expect(layout.velocities[offset]).toBe(1);
    expect(layout.velocities[offset + 1]).toBe(2);
    expect(layout.velocities[offset + 2]).toBe(3);
  });

  // Flattening is the plane-projection constraint's job; the buffer always seeds
  // full 3D kinematics and lets the constraint glide z toward the frame at tick time.
  it("preserves z and vz regardless of dimensionality (constraint flattens, not the buffer)", () => {
    const layout = createSimulationBufferLayout({
      nodes: [node("a", { x: 1, y: 2, z: 99, vx: 3, vy: 4, vz: 88 })],
      links: [],
      generation: 1,
      dimensionality: 2,
    });

    expect(layout.positions[2]).toBe(99);
    expect(layout.velocities[2]).toBe(88);
  });

  it("encodes fixed coordinates with NaN free slots and a flag", () => {
    const layout = createSimulationBufferLayout({
      nodes: [
        node("free"),
        node("fixed", { fx: 1, fy: 2, fz: 3 }),
      ],
      links: [],
      generation: 1,
      dimensionality: 3,
    });

    expect(Number.isNaN(layout.fixed[0])).toBe(true);
    expect(layout.fixed[3]).toBe(0);
    const fixedOffset = NODE_STRIDE;
    expect(layout.fixed[fixedOffset]).toBe(1);
    expect(layout.fixed[fixedOffset + 1]).toBe(2);
    expect(layout.fixed[fixedOffset + 2]).toBe(3);
    expect(layout.fixed[fixedOffset + 3]).toBe(1);
    expect(Number.isNaN(FIXED_FREE_VALUE)).toBe(true);
  });
});
