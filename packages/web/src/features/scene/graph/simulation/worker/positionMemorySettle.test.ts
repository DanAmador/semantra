import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import {
  createSimulationBufferLayout,
  NODE_STRIDE,
  type SimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { computeStructureHeat } from "@/features/scene/graph/simulation/domain/reheatPolicy";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";
import {
  __resetScenePositionMemoryForTest,
  recallRememberedPosition,
  rememberDepartedNodes,
} from "@/features/scene/graph/simulation/state/scenePositionMemory";

/**
 * #75 on the real worker adapter with the Force preset's real plan and the shipped Graphify
 * sample: settle the Scene, toggle a query's worth of nodes off (everything under `src/utils`,
 * 65 of 393 nodes), let the rest settle, toggle them back on. With position memory they come
 * back where they were; without it they re-bloom around their neighbours.
 */
const SAMPLE = readGraphFiles([
  {
    name: "graph.json",
    json: JSON.parse(
      readFileSync(
        new URL("../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
        "utf8",
      ),
    ),
  },
]).result.payload;

const FORCE_SPECS = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "force")!, null, 3);
/** Five seconds at the worker's fixed 1/60 s step. */
const SETTLE_TICKS = 300;
/** The Force preset's link rest length (260). */
const LINK_REST = (FORCE_SPECS.find((spec) => spec.type === "d3/link")!.params as { distance: number }).distance;

const sourceFileOf = (node: (typeof SAMPLE.nodes)[number]) =>
  String((node.properties as { source_file?: unknown } | undefined)?.source_file ?? "");
const TOGGLED = new Set(SAMPLE.nodes.filter((node) => sourceFileOf(node).startsWith("src/utils/")).map((node) => node.id));
const ALL_IDS = new Set(SAMPLE.nodes.map((node) => node.id));
const STAYING_IDS = new Set([...ALL_IDS].filter((id) => !TOGGLED.has(id)));

const reheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

type Positions = Map<string, { x: number; y: number; z: number }>;

/** One topology rebuild as `simulationCreate` seeds it, then the worker settling it. Returns the
 *  seeded positions and the settled layout (positions written back, as `useSimulationWorker` does). */
const rebuildAndSettle = ({
  ids,
  previous,
  remember,
  alpha,
  generation,
}: {
  ids: ReadonlySet<string>;
  previous: Positions;
  remember: boolean;
  alpha: number;
  generation: number;
}) => {
  const nodes = SAMPLE.nodes
    .filter((node) => ids.has(node.id))
    .map((node) => ({ id: node.id, label: node.label, type: node.type, properties: node.properties }) as SimulationNode);
  const links = SAMPLE.links
    .filter((link) => ids.has(String(link.source)) && ids.has(String(link.target)))
    .map((link) => ({ id: link.id, source: link.source, target: link.target, type: link.type }) as unknown as SimulationLink);
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: previous,
    layoutMode: "force",
    forceSpecs: FORCE_SPECS,
    ...(remember ? { rememberedPositionOf: recallRememberedPosition } : {}),
  });
  const seeded: Positions = new Map(nodes.map((node) => [String(node.id), { x: node.x!, y: node.y!, z: node.z! }]));
  const layout = createSimulationBufferLayout({ nodes, links, generation, dimensionality: 3 });
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 3, { alpha, alphaTarget: 0 });
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation, specs: FORCE_SPECS }).workerLayers,
    runtime: {
      dimensionality: 3,
      nodeScales: new Float32Array(layout.nodeIds.length).fill(1),
      clusterTargets: new Float32Array(layout.nodeIds.length * NODE_STRIDE),
      semanticInfluences: {},
      projectionFrame: null,
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: "plain",
    topologyGeneration: generation,
    reheat,
  });
  adapter.tick(SETTLE_TICKS);
  adapter.writePositions(layout.positions);
  adapter.dispose();
  return { seeded, layout };
};

const positionsOf = (layout: SimulationBufferLayout): Positions =>
  new Map(
    layout.nodeIds.map((id, index) => [
      id,
      {
        x: layout.positions[index * NODE_STRIDE]!,
        y: layout.positions[index * NODE_STRIDE + 1]!,
        z: layout.positions[index * NODE_STRIDE + 2]!,
      },
    ]),
  );

/** Mean distance of the toggled nodes from where they were before the toggle. */
const meanDrift = (before: Positions, after: Positions) => {
  let total = 0;
  for (const id of TOGGLED) {
    const a = before.get(id)!;
    const b = after.get(id)!;
    total += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  return total / TOGGLED.size;
};

const HEAT = computeStructureHeat({ added: 0, removed: TOGGLED.size, total: ALL_IDS.size });

/** The Scene settled, then the query toggled off and the rest settled without it. The same with
 *  or without memory: every staying node is in the live layout either way. */
const settleThenToggleOff = () => {
  __resetScenePositionMemoryForTest();
  const settled = rebuildAndSettle({ ids: ALL_IDS, previous: new Map(), remember: true, alpha: 1, generation: 1 });
  rememberDepartedNodes(settled.layout, STAYING_IDS);
  const off = rebuildAndSettle({ ids: STAYING_IDS, previous: positionsOf(settled.layout), remember: true, alpha: HEAT, generation: 2 });
  rememberDepartedNodes(off.layout, ALL_IDS);
  return { before: positionsOf(settled.layout), whileOff: positionsOf(off.layout) };
};

/** The query toggled back on; `remember` lets the returning nodes use position memory. */
const toggleOn = (whileOff: Positions, remember: boolean) => {
  const on = rebuildAndSettle({ ids: ALL_IDS, previous: whileOff, remember, alpha: HEAT, generation: 3 });
  return { seeded: on.seeded, after: positionsOf(on.layout) };
};

describe("toggling a query off and on keeps its nodes where they were (#75)", () => {
  let before: Positions;
  let withMemory: ReturnType<typeof toggleOn>;
  let withoutMemory: ReturnType<typeof toggleOn>;
  beforeAll(() => {
    const scene = settleThenToggleOff();
    before = scene.before;
    withoutMemory = toggleOn(scene.whileOff, false);
    withMemory = toggleOn(scene.whileOff, true);
  });
  afterAll(() => __resetScenePositionMemoryForTest());

  it("toggles a real query's worth of the sample", () => {
    expect(TOGGLED.size).toBeGreaterThan(40);
    expect(TOGGLED.size).toBeLessThan(ALL_IDS.size / 4);
  });

  it("seeds every returning node exactly where it was", () => {
    expect(meanDrift(before, withMemory.seeded)).toBeLessThan(1e-3);
  });

  it("once settled, the returning nodes are still close to where they were: a fraction of a link", () => {
    // Measured: about 28 world units (the link rest length is 260).
    expect(meanDrift(before, withMemory.after)).toBeLessThan(0.25 * LINK_REST);
  });

  it("lands far closer than re-seeding them from scratch does", () => {
    // Measured: about 28 against 238 world units.
    expect(meanDrift(before, withMemory.after)).toBeLessThan(0.25 * meanDrift(before, withoutMemory.after));
  });
});
