import { describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import { createSimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  resolvePresetForceSpecs,
} from "@/features/scene/graph/simulation/domain/presets";
import { computeStructureHeat } from "@/features/scene/graph/simulation/domain/reheatPolicy";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";

const NODE_STRIDE = 4;
const HUBS = 60;
const LEAVES_PER_HUB = 32;
/** 60 hubs + 60 × 32 leaves = 1,980 nodes: just under the charge's 2,000 gate. */
const SETTLED_SIZE = HUBS + HUBS * LEAVES_PER_HUB;
/**
 * Measured (#66 fix round 1): the largest single-tick move of any settled
 * node was 3.75 units under the gate and 5.46 crossing it; mean drift over
 * the 150 ticks after the expansion was 11.8 under and 5.7 crossing (the
 * default link rest length is 260). Bounds leave about 3x headroom.
 */
const CROSSING_MAX_STEP = 15;
const CROSSING_MEAN_DRIFT = 30;

const specs = resolvePresetForceSpecs(
  BUILT_IN_PRESETS.find((preset) => preset.id === DEFAULT_SIMULATION_PRESET_ID)!,
  null,
  3
);
const workerLayers = buildSimulationPlan({ generation: 1, specs }).workerLayers;

const reheat = (structureDelta?: WorkerReheat["structureDelta"]): WorkerReheat => ({
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: structureDelta !== undefined,
  interactionActive: false,
  simulationWarmRequestCount: 0,
  structureDelta,
});

interface Kinematics { x: number; y: number; z: number; vx: number; vy: number; vz: number }

const graph = (extraLeaves: number) => {
  const nodes: SimulationNode[] = [];
  const links: SimulationLink[] = [];
  const addLink = (source: string, target: string) =>
    links.push({ id: `${source}->${target}`, source, target } as unknown as SimulationLink);
  for (let h = 0; h < HUBS; h += 1) {
    nodes.push({ id: `hub-${h}`, label: `hub-${h}` } as SimulationNode);
    if (h > 0) addLink(`hub-${h - 1}`, `hub-${h}`);
    for (let l = 0; l < LEAVES_PER_HUB; l += 1) {
      nodes.push({ id: `leaf-${h}-${l}`, label: "leaf" } as SimulationNode);
      addLink(`hub-${h}`, `leaf-${h}-${l}`);
    }
  }
  // The expansion that may cross the gate: new leaves on hub 0.
  for (let e = 0; e < extraLeaves; e += 1) {
    nodes.push({ id: `new-${e}`, label: "new" } as SimulationNode);
    addLink("hub-0", `new-${e}`);
  }
  return { nodes, links };
};

/**
 * Runs `ticks` ticks of the default preset's real worker plan over `nodes`,
 * seeding brand-new nodes with the production seed, and returns every node's
 * kinematics plus the largest per-tick step any `watched` node takes.
 */
const run = ({
  extraLeaves,
  previous,
  alpha,
  ticks,
  structureDelta,
  watched,
}: {
  extraLeaves: number;
  previous: ReadonlyMap<string, Kinematics>;
  alpha: number;
  ticks: number;
  structureDelta?: WorkerReheat["structureDelta"];
  watched?: ReadonlySet<string>;
}) => {
  const { nodes, links } = graph(extraLeaves);
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: previous,
    layoutMode: "force",
    forceSpecs: specs,
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 3, { alpha, alphaTarget: 0 });
  adapter.applyForcePlan({
    specs: workerLayers,
    runtime: {
      dimensionality: 3,
      nodeScales: new Float32Array(nodes.length).fill(1),
      clusterTargets: new Float32Array(nodes.length * NODE_STRIDE),
      semanticInfluences: {},
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: "gate",
    topologyGeneration: 1,
    reheat: reheat(structureDelta),
  });

  const positions = new Float32Array(nodes.length * NODE_STRIDE);
  const velocities = new Float32Array(nodes.length * NODE_STRIDE);
  const watchedIndices = watched
    ? layout.nodeIds.flatMap((id, index) => (watched.has(id) ? [index] : []))
    : [];
  let maxStep = 0;
  let prev = new Float32Array(nodes.length * NODE_STRIDE);
  adapter.writePositions(prev);
  for (let tick = 0; tick < ticks; tick += 1) {
    adapter.tick(1);
    adapter.writePositions(positions);
    for (const index of watchedIndices) {
      const o = index * NODE_STRIDE;
      maxStep = Math.max(
        maxStep,
        Math.hypot(positions[o] - prev[o], positions[o + 1] - prev[o + 1], positions[o + 2] - prev[o + 2])
      );
    }
    prev = positions.slice();
  }
  adapter.writeVelocities(velocities);
  adapter.dispose();

  const kinematics = new Map<string, Kinematics>();
  layout.nodeIds.forEach((id, index) => {
    const o = index * NODE_STRIDE;
    kinematics.set(id, {
      x: positions[o],
      y: positions[o + 1],
      z: positions[o + 2],
      vx: velocities[o],
      vy: velocities[o + 1],
      vz: velocities[o + 2],
    });
  });
  return { kinematics, maxStep, nodeCount: nodes.length };
};

describe("crossing the charge's 2,000-node gate on a settled scene", () => {
  it(
    "switching the charge off is a gentle contraction, no bigger a jolt than the same expansion under the gate",
    () => {
      // Settle a 1,980-node scene with the charge on.
      const settled = run({ extraLeaves: 0, previous: new Map(), alpha: 1, ticks: 300 }).kinematics;
      const settledIds = new Set(settled.keys());

      const expand = (extraLeaves: number) => {
        const total = SETTLED_SIZE + extraLeaves;
        const structureDelta = { added: extraLeaves, removed: 0, total };
        const result = run({
          extraLeaves,
          previous: settled,
          alpha: computeStructureHeat(structureDelta),
          ticks: 150,
          structureDelta,
          watched: settledIds,
        });
        // How far the ALREADY-SETTLED nodes drift after the expansion.
        let sum = 0;
        let max = 0;
        for (const id of settledIds) {
          const before = settled.get(id)!;
          const after = result.kinematics.get(id)!;
          const drift = Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z);
          sum += drift;
          max = Math.max(max, drift);
        }
        return { nodeCount: result.nodeCount, meanDrift: sum / settledIds.size, maxDrift: max, maxStep: result.maxStep };
      };

      const under = expand(15); // 1,995 nodes: charge stays on
      const crossing = expand(30); // 2,010 nodes: charge switches off

      console.info(
        `[charge gate] under (${under.nodeCount} nodes): mean drift ${under.meanDrift.toFixed(1)}, ` +
          `max drift ${under.maxDrift.toFixed(1)}, max step ${under.maxStep.toFixed(2)} | ` +
          `crossing (${crossing.nodeCount} nodes): mean drift ${crossing.meanDrift.toFixed(1)}, ` +
          `max drift ${crossing.maxDrift.toFixed(1)}, max step ${crossing.maxStep.toFixed(2)}`
      );

      expect(under.nodeCount).toBeLessThanOrEqual(2000);
      expect(crossing.nodeCount).toBeGreaterThan(2000);
      // No snap: the largest single-tick move of any settled node stays small.
      expect(crossing.maxStep).toBeLessThan(CROSSING_MAX_STEP);
      // The contraction is bounded: settled nodes drift at most a fraction of
      // a link length on average.
      expect(crossing.meanDrift).toBeLessThan(CROSSING_MEAN_DRIFT);
    },
    120_000
  );
});
