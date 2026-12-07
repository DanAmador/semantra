import { describe, expect, it } from "vitest";

import {
  buildProjectionSimulationLayout,
  createOriginResetTransferLayout,
} from "./projectionBufferAdapter";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";

const node = (id: string, extra: Partial<SimulationNode> = {}): SimulationNode =>
  ({ id, ...extra }) as SimulationNode;

const link = (source: string, target: string): SimulationLink =>
  ({ source, target }) as unknown as SimulationLink;

describe("projectionBufferAdapter", () => {
  it("builds a topology buffer from projection nodes and links", () => {
    const layout = buildProjectionSimulationLayout({
      nodes: [node("a"), node("b")],
      links: [link("a", "b")],
      generation: 3,
      dimensionality: 3,
    });

    expect(layout.generation).toBe(3);
    expect(layout.nodeCount).toBe(2);
    expect(layout.linkCount).toBe(1);
    expect(Array.from(layout.links)).toEqual([0, 1]);
  });

  it("preserves old positions by id during rebuild", () => {
    const previousNodes = [node("b", { x: 9, y: 8, z: 7 })];
    const layout = buildProjectionSimulationLayout({
      nodes: [node("a"), node("b")],
      links: [],
      generation: 1,
      dimensionality: 3,
      previousNodes,
    });

    const offset = layout.nodeIndexById.get("b")! * 4;
    expect(layout.positions[offset]).toBe(9);
    expect(layout.positions[offset + 1]).toBe(8);
    expect(layout.positions[offset + 2]).toBe(7);
  });

  it("creates origin reset transfer buffers without dropping links", () => {
    const layout = buildProjectionSimulationLayout({
      nodes: [node("a", { x: 100 }), node("b", { x: 200 })],
      links: [link("a", "b")],
      generation: 1,
      dimensionality: 3,
    });

    const reset = createOriginResetTransferLayout(layout);
    expect(reset.linkCount).toBe(1);
    expect(Array.from(reset.links)).toEqual([0, 1]);
    expect(reset.positions[0]).toBe(0);
    expect(reset.positions[4]).toBe(0);
  });
});
