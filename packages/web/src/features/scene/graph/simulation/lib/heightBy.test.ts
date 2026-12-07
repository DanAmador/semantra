import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { describe, expect, it, vi } from "vitest";

import { heightLayout, heightLinkHolding, heightValue, withHeight, type HeightInput } from "./heightBy";
import { buildLinkWeights } from "./linkWeights";

import { LINKS_FACT, workOutGraphFacts } from "@/features/graph-facts/graphFacts";
import { ROLE_FACT } from "@/features/graph-facts/role";
import {
  createSimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { mergeForceSpecs } from "@/features/scene/graph/simulation/domain/forceEngine/mergeForceSpecs";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { PLANE_CONSTRAINT_SETTLE_MS } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { HEIGHT_BY_CONTRIBUTION } from "@/features/scene/graph/simulation/lib/heightBy";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";
import { D3SimulationAdapter } from "@/features/scene/graph/simulation/worker/d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "@/features/scene/graph/simulation/worker/workerMessages";
import { createWorkerForceRegistry } from "@/features/scene/graph/simulation/worker/workerRegistry";
import { WORLD_XY_FRAME } from "@/shared/store";

/** The shipped vault-like sample, read as a drop reads it. */
const SAMPLE = readGraphFiles([
  {
    name: "graph.json",
    json: JSON.parse(
      readFileSync(new URL("../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8"),
    ),
  },
]).result.payload;

const inputOf = (
  nodes: readonly { id: string; label?: string | null; type?: string | null; properties?: Record<string, unknown> | null }[],
  links: readonly { source: string; target: string; type?: string | null }[],
): HeightInput => {
  const facts = workOutGraphFacts({ nodes, links });
  const roles = facts.valuesOf(ROLE_FACT.name);
  const counts = facts.valuesOf(LINKS_FACT.name);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return {
    ids: nodes.map((node) => node.id),
    roleOf: (id) => roles.get(id),
    linksOf: (id) => Number(counts.get(id) ?? 0),
    valueOf: (id, field) => byId.get(id)?.properties?.[field],
  };
};

const NODE_STRIDE = 4;
const reheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

/** Force in 2D with Height by role, on the real worker adapter: each node's settled y. */
const settleByRole = () => {
  const input = inputOf(SAMPLE.nodes, SAMPLE.links);
  const height = heightLayout(input, { by: "role" }, "role");
  const forceSpecs = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "force")!, null, 2);
  const nodes = SAMPLE.nodes.map((node) => ({ id: node.id, label: node.label, type: node.type }) as SimulationNode);
  const links = SAMPLE.links.map(
    (link) => ({ id: link.id, source: link.source, target: link.target, type: link.type }) as unknown as SimulationLink,
  );
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: new Map(),
    layoutMode: "force",
    forceSpecs,
    dimensionality: 2,
    projectionFrame: WORLD_XY_FRAME,
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 2 });
  const targets = withHeight(new Map(), height.yOf);
  const clusterTargets = new Float32Array(layout.nodeIds.length * NODE_STRIDE);
  layout.nodeIds.forEach((id, index) => {
    const target = targets.get(id)!;
    clusterTargets.set([target.x, target.y, target.z], index * NODE_STRIDE);
  });
  const nowSpy = vi.spyOn(performance, "now").mockReturnValue(1_000);
  const weights = buildLinkWeights(layout, heightLinkHolding(height, 260)!);
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 2, { alpha: 1, alphaTarget: 0 });
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation: 1, specs: mergeForceSpecs(forceSpecs, [HEIGHT_BY_CONTRIBUTION]) }).workerLayers,
    runtime: {
      dimensionality: 2,
      nodeScales: new Float32Array(layout.nodeIds.length).fill(1),
      clusterTargets,
      linkStrengths: weights.strengths,
      ...(weights.distances ? { linkDistances: weights.distances } : {}),
      semanticInfluences: {},
      // The world XY plane (`WORLD_XY_FRAME`), as the main thread posts it.
      projectionFrame: { normal: [0, 0, 1], origin: [0, 0, 0], epoch: 1 },
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: "height-by-role",
    topologyGeneration: 1,
    reheat,
  });
  // The plane constraint glides in over wall time; pin the clock past it so the run is flat.
  nowSpy.mockReturnValue(1_000 + PLANE_CONSTRAINT_SETTLE_MS + 1);
  adapter.tick(300);
  nowSpy.mockRestore();
  const buffer = new Float32Array(layout.nodeIds.length * NODE_STRIDE);
  adapter.writePositions(buffer);
  adapter.dispose();
  const yById = new Map(layout.nodeIds.map((id, index) => [id, buffer[index * NODE_STRIDE + 1]!]));
  return { input, height, yById };
};

describe("Height by role (semantra/obsidian-demo/145)", () => {
  const { input, height, yById } = settleByRole();
  const roleOrder = ["Hub", "Map of maps", "Map", "Linked", "Unlinked"] as const;
  const ysOf = (role: string) => input.ids.filter((id) => input.roleOf(id) === role).map((id) => yById.get(id)!);

  it("places Hubs above Maps above Linked above Unlinked once Force settles in 2D", () => {
    const present = roleOrder.filter((role) => ysOf(role).length > 0);
    // The sample has Hubs, Maps, Linked and Unlinked notes.
    expect(present).toEqual(expect.arrayContaining(["Hub", "Map", "Linked", "Unlinked"]));
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    const medians = present.map((role) => median(ysOf(role)));
    for (let index = 1; index < medians.length; index += 1) expect(medians[index]!).toBeLessThan(medians[index - 1]!);
    // Most of each role's nodes sit inside their own band.
    for (const role of present) {
      const band = height.bands[roleOrder.indexOf(role)]!;
      const inside = ysOf(role).filter((y) => y <= band.top + 40 && y >= band.bottom - 40).length;
      expect(inside / ysOf(role).length).toBeGreaterThan(0.8);
    }
  });

  it("names five bands top down with their shares and counts", () => {
    expect(height.bands.map((band) => [band.level, band.name])).toEqual([
      [5, "Hubs"],
      [4, "Maps of maps"],
      [3, "Maps"],
      [2, "Linked"],
      [1, "Unlinked"],
    ]);
    expect(height.bands.reduce((sum, band) => sum + band.count, 0)).toBe(input.ids.length);
    const span = height.bands[0]!.top - height.bands[4]!.bottom;
    expect((height.bands[0]!.top - height.bands[0]!.bottom) / span).toBeCloseTo(0.1);
    expect((height.bands[3]!.top - height.bands[3]!.bottom) / span).toBeCloseTo(0.285);
  });
});

describe("Height by a field (semantra/obsidian-demo/145)", () => {
  const nodes = [
    { id: "a", properties: { rating: 1, created: "2024-01-01" } },
    { id: "b", properties: { rating: "5", created: "2025-01-01" } },
    { id: "c", properties: { rating: 3, created: "2024-07-02T10:00" } },
    { id: "d", properties: {} },
  ];
  const input = inputOf(nodes, []);
  const ys = (field: string) => heightLayout(input, { by: "field", field }, field).yOf;

  it("scales a number field over the height, the highest at the top", () => {
    const y = ys("rating");
    expect(y.get("b")!).toBeGreaterThan(y.get("c")!);
    expect(y.get("c")!).toBeGreaterThan(y.get("a")!);
    // Linear: 3 is halfway between 1 and 5.
    expect(y.get("c")!).toBeCloseTo((y.get("a")! + y.get("b")!) / 2);
    // No value: under the lowest.
    expect(y.get("d")!).toBeLessThan(y.get("a")!);
  });

  it("scales a date field by time, the latest at the top", () => {
    const y = ys("created");
    expect(y.get("b")!).toBeGreaterThan(y.get("c")!);
    expect(y.get("c")!).toBeGreaterThan(y.get("a")!);
    expect(heightLayout(input, { by: "field", field: "created" }, "x").bands).toEqual([]);
  });

  it("reads numbers, numeric text and dates, nothing else", () => {
    expect(heightValue(4)).toBe(4);
    expect(heightValue(" 7 ")).toBe(7);
    expect(heightValue("2026-03-17")).toBe(Date.UTC(2026, 2, 17));
    expect(heightValue("soon")).toBeNull();
    expect(heightValue("")).toBeNull();
    expect(heightValue(Number.NaN)).toBeNull();
  });

  it("swaps only y in the layout's targets", () => {
    const out = withHeight(new Map([["a", { x: 3, y: 9, z: 4 }]]), new Map([["a", 1], ["b", 2]]));
    expect(out.get("a")).toEqual({ x: 3, y: 1, z: 4 });
    expect(out.get("b")).toEqual({ x: 0, y: 2, z: 0 });
  });
});
