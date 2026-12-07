import { forceSimulation } from "d3-force-3d";
import { describe, expect, it } from "vitest";

import { createWorkerForceRegistry } from "./workerRegistry";

import { D3_FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import type { D3Force, ForceRuntimeContext } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";

const node = (id: string, x: number): SimulationNode =>
  ({ id, label: id, x, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }) as SimulationNode;

/** Two separate pairs, each 500 apart: a0-a1 (layout link 0) and b0-b1 (layout link 1). */
const twoPairs = () => {
  const nodes = [node("a0", 0), node("a1", 500), node("b0", 0), node("b1", 500)];
  nodes[2]!.y = 1000;
  nodes[3]!.y = 1000;
  const links = [
    { source: nodes[0], target: nodes[1], layoutIndex: 0 },
    { source: nodes[2], target: nodes[3], layoutIndex: 1 },
  ] as unknown as SimulationLink[];
  return { nodes, links };
};

const layoutIndex = (link: unknown) => (link as { layoutIndex: number }).layoutIndex;

const makeLink = (params: { strength: number; distance: number }, ctx: Partial<ForceRuntimeContext>) =>
  createWorkerForceRegistry()
    .get(D3_FORCE_TYPES.LINK)!
    .createForce(params as never, { dimensionality: 3, ...ctx } as ForceRuntimeContext) as D3Force<
    SimulationNode,
    SimulationLink
  > & { strength: (value?: number) => unknown };

const gapAfterTicks = (force: D3Force<SimulationNode, SimulationLink>, nodes: SimulationNode[], ticks: number) => {
  const sim = forceSimulation<SimulationNode, SimulationLink>(nodes, 3)
    .force("link", force as never)
    .stop();
  sim.tick(ticks);
  return {
    a: (nodes[1]!.x ?? 0) - (nodes[0]!.x ?? 0),
    b: (nodes[3]!.x ?? 0) - (nodes[2]!.x ?? 0),
  };
};

describe("worker link force: per-link strength and length (#116)", () => {
  it("pulls a cross-link with its share of the strength", () => {
    const { nodes, links } = twoPairs();
    const shares = [1, 0.15];
    const force = makeLink(
      { strength: 0.5, distance: 100 },
      { links, getLinkStrengthShare: (link) => shares[layoutIndex(link)]! },
    );
    const gap = gapAfterTicks(force, nodes, 1);
    const pulledA = 500 - gap.a;
    const pulledB = 500 - gap.b;
    expect(pulledA).toBeGreaterThan(0);
    expect(pulledB / pulledA).toBeCloseTo(0.15, 5);
  });

  it("settles each link at its own length, and the force's own length where it has none", () => {
    const { nodes, links } = twoPairs();
    const force = makeLink(
      { strength: 1, distance: 100 },
      { links, getLinkDistance: (link) => (layoutIndex(link) === 0 ? 300 : null) },
    );
    const gap = gapAfterTicks(force, nodes, 300);
    expect(gap.a).toBeCloseTo(300, 0);
    expect(gap.b).toBeCloseTo(100, 0);
  });

  it("keeps the shares when the pipeline sets a new strength in place", () => {
    const { nodes, links } = twoPairs();
    const shares = [1, 0.15];
    const force = makeLink(
      { strength: 0.2, distance: 100 },
      { links, getLinkStrengthShare: (link) => shares[layoutIndex(link)]! },
    );
    expect(force.strength()).toBe(0.2);
    force.strength(0.5);
    expect(force.strength()).toBe(0.5);
    const gap = gapAfterTicks(force, nodes, 1);
    expect((500 - gap.b) / (500 - gap.a)).toBeCloseTo(0.15, 5);
  });

  it("is d3's plain link force when the runtime carries no shares", () => {
    const { nodes, links } = twoPairs();
    const force = makeLink({ strength: 0.5, distance: 100 }, { links });
    const gap = gapAfterTicks(force, nodes, 1);
    expect(gap.a).toBeCloseTo(gap.b, 6);
  });
});
