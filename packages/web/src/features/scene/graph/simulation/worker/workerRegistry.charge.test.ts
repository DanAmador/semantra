import { forceSimulation } from "d3-force-3d";
import { describe, expect, it } from "vitest";

import { createWorkerForceRegistry } from "./workerRegistry";

import {
  applyForcePipeline,
  type ForceInstanceCache,
} from "@/features/scene/graph/simulation/domain/forceEngine/applyForcePipeline";
import { D3_FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import type { D3Force } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";

const makeCharge = (params: Record<string, number>) =>
  createWorkerForceRegistry()
    .get(D3_FORCE_TYPES.CHARGE)!
    .createForce(params as never, {} as never) as D3Force<SimulationNode>;

const cluster = (count: number): SimulationNode[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `n${i}`,
    label: `n${i}`,
    x: Math.cos(i) * 20,
    y: Math.sin(i) * 20,
    z: i,
    vx: 0,
    vy: 0,
    vz: 0,
  })) as SimulationNode[];

/** Total distance the nodes moved in one tick under this force alone. */
const movementUnder = (force: D3Force<SimulationNode>, nodes: SimulationNode[]) => {
  const before = nodes.map((node) => [node.x ?? 0, node.y ?? 0, node.z ?? 0]);
  const sim = forceSimulation<SimulationNode, SimulationLink>(nodes, 3)
    .force("charge", force as never)
    .stop();
  sim.tick(1);
  return nodes.reduce(
    (sum, node, i) =>
      sum +
      Math.hypot(
        (node.x ?? 0) - before[i][0],
        (node.y ?? 0) - before[i][1],
        (node.z ?? 0) - before[i][2]
      ),
    0
  );
};

describe("worker charge force", () => {
  it("uses the spec's theta when given (default Barnes-Hut 1.5 otherwise)", () => {
    const tuned = makeCharge({ strength: -40, distanceMax: 300, theta: 0.9 }) as unknown as {
      theta: () => number;
    };
    const legacy = makeCharge({ strength: -90, distanceMax: 320 }) as unknown as {
      theta: () => number;
    };
    expect(tuned.theta()).toBe(0.9);
    expect(legacy.theta()).toBe(1.5);
  });

  it("repels in a scene at or under maxNodes", () => {
    const force = makeCharge({ strength: -40, distanceMax: 300, maxNodes: 12 });
    expect(movementUnder(force, cluster(12))).toBeGreaterThan(1);
  });

  it("switches itself off in a scene larger than maxNodes (large scenes stay fast)", () => {
    const force = makeCharge({ strength: -40, distanceMax: 300, maxNodes: 12 });
    expect(movementUnder(force, cluster(13))).toBe(0);
  });

  it("has no size limit without maxNodes", () => {
    const force = makeCharge({ strength: -40, distanceMax: 300 });
    expect(movementUnder(force, cluster(13))).toBeGreaterThan(1);
  });
});

describe("worker charge force: cheap in-place edits (maxNodes included)", () => {
  const fakeSim = () => {
    const forces = new Map<string, unknown>();
    return {
      forces,
      force: (id: string, force: unknown) => {
        forces.set(id, force);
        return null;
      },
    };
  };
  const chargeSpec = (params: Record<string, number>) =>
    ({ id: "charge", type: D3_FORCE_TYPES.CHARGE, enabled: true, params }) as never;

  it("a strength, theta or maxNodes edit keeps the same force (no dispose and recreate)", () => {
    const registry = createWorkerForceRegistry();
    const sim = fakeSim();
    const cache: ForceInstanceCache = new Map();
    const base = { strength: -40, distanceMax: 300, theta: 0.9, maxNodes: 2000 };

    applyForcePipeline(sim as never, [chargeSpec(base)], registry, { dimensionality: 3 }, cache);
    const first = sim.forces.get("charge");
    applyForcePipeline(
      sim as never,
      [chargeSpec({ ...base, strength: -55, theta: 1.2, maxNodes: 500 })],
      registry,
      { dimensionality: 3 },
      cache
    );

    const second = sim.forces.get("charge") as unknown as {
      theta: () => number;
      maxNodes: () => number;
    };
    expect(second).toBe(first);
    expect(second.theta()).toBe(1.2);
    expect(second.maxNodes()).toBe(500);
  });

  it("a maxNodes edit re-derives the gate against the scene it already has", () => {
    const force = makeCharge({ strength: -40, distanceMax: 300, maxNodes: 2000 }) as D3Force<SimulationNode> & {
      maxNodes: (value: number) => unknown;
    };
    const nodes = cluster(13);
    const sim = forceSimulation<SimulationNode, SimulationLink>(nodes, 3)
      .force("charge", force as never)
      .stop();

    force.maxNodes(12);
    const before = nodes.map((node) => node.x);
    sim.tick(1);
    expect(nodes.map((node) => node.x)).toEqual(before);

    force.maxNodes(13);
    sim.tick(1);
    expect(nodes.map((node) => node.x)).not.toEqual(before);
  });
});
