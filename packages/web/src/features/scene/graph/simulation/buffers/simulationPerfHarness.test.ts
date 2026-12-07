import { describe, expect, it } from "vitest";

import { buildProjectionSimulationLayout } from "./projectionBufferAdapter";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";

const buildGraph = (nodeCount: number, linkCount: number) => {
  const nodes: SimulationNode[] = Array.from({ length: nodeCount }, (_, index) => ({
    id: `node-${index}`,
    label: `Node ${index}`,
    x: index,
    y: index % 10,
    z: index % 7,
  })) as SimulationNode[];
  const links: SimulationLink[] = Array.from({ length: linkCount }, (_, index) => ({
    source: `node-${index % nodeCount}`,
    target: `node-${(index * 7 + 1) % nodeCount}`,
  })) as unknown as SimulationLink[];
  return { nodes, links };
};

describe("simulation buffer perf harness", () => {
  it("packs a 1000 node / 3000 link graph into fixed-size typed buffers", () => {
    const { nodes, links } = buildGraph(1000, 3000);
    const layout = buildProjectionSimulationLayout({
      nodes,
      links,
      generation: 1,
      dimensionality: 3,
    });

    expect(layout.nodeCount).toBe(1000);
    expect(layout.linkCount).toBe(3000);
    expect(layout.positions.length).toBe(4000);
    expect(layout.velocities.length).toBe(4000);
    expect(layout.fixed.length).toBe(4000);
    expect(layout.nodeMeta.length).toBe(4000);
    expect(layout.links.length).toBe(6000);
  });
});
