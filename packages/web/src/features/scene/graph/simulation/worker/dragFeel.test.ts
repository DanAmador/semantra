import { describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import {
  createSimulationBufferLayout,
  HELD_CONSTRAINT_FLAG,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  resolvePresetForceSpecs,
} from "@/features/scene/graph/simulation/domain/presets";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";

const NODE_STRIDE = 4;
const DRAG_TICKS = 45; // 0.75s at the worker's 60 ticks/s
const DRAG_DISTANCE = 300;

const quietReheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

/**
 * A settled scene through the default preset's real worker plan: a hub with
 * 40 leaves (the node that gets dragged), and a chain of three 30-leaf
 * clusters hanging off it (the far side of the scene).
 */
const settledScene = () => {
  const specs = resolvePresetForceSpecs(
    BUILT_IN_PRESETS.find((preset) => preset.id === DEFAULT_SIMULATION_PRESET_ID)!,
    null,
    3
  );
  const nodes: SimulationNode[] = [];
  const links: SimulationLink[] = [];
  const add = (id: string) => nodes.push({ id, label: id } as SimulationNode);
  const link = (source: string, target: string) =>
    links.push({ id: `${source}->${target}`, source, target } as unknown as SimulationLink);
  add("hub");
  for (let i = 0; i < 40; i += 1) {
    add(`hub-leaf-${i}`);
    link("hub", `hub-leaf-${i}`);
  }
  for (let c = 0; c < 3; c += 1) {
    add(`cluster-${c}`);
    link(c === 0 ? "hub" : `cluster-${c - 1}`, `cluster-${c}`);
    for (let i = 0; i < 30; i += 1) {
      add(`far-${c}-${i}`);
      link(`cluster-${c}`, `far-${c}-${i}`);
    }
  }
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: new Map(),
    layoutMode: "force",
    forceSpecs: specs,
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 3, { alpha: 1, alphaTarget: 0 });
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation: 1, specs }).workerLayers,
    runtime: {
      dimensionality: 3,
      nodeScales: new Float32Array(nodes.length).fill(1),
      clusterTargets: new Float32Array(nodes.length * NODE_STRIDE),
      semanticInfluences: {},
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: "drag",
    topologyGeneration: 1,
    reheat: quietReheat,
  });
  adapter.tick(400);
  return { adapter, layout };
};

interface DragStyle {
  /** Global alpha and alphaTarget while the node is held (0: the drag leaves alpha alone). */
  globalHeat: number;
  /** #67: heat the dragged node's neighbourhood locally. */
  localHeat: boolean;
  /** #67: the release velocity (world units per tick along the drag). */
  releaseSpeed: number;
  /** #109: the released node is held where it comes to rest. */
  hold: boolean;
}

/** The old drag: global alpha 0.3 / 0.3, no local heat, released at rest. */
const OLD_DRAG: DragStyle = { globalHeat: 0.3, localHeat: false, releaseSpeed: 0, hold: false };
/** The drag now (#67, #109): local heat only, a flick's inertia, and held where it lands. */
const NEW_DRAG: DragStyle = { globalHeat: 0, localHeat: true, releaseSpeed: 20, hold: true };

const dragHub = (style: DragStyle) => {
  const { adapter, layout } = settledScene();
  const n = layout.nodeCount;
  const index = (id: string) => layout.nodeIndexById.get(id)!;
  const hub = index("hub");
  const leaves = Array.from({ length: 40 }, (_, i) => index(`hub-leaf-${i}`));
  const far = layout.nodeIds.flatMap((id, i) => (id.startsWith("far-2-") ? [i] : []));
  const positions = () => {
    const out = new Float32Array(n * NODE_STRIDE);
    adapter.writePositions(out);
    return out;
  };
  const at = (p: Float32Array, i: number) => [p[i * NODE_STRIDE], p[i * NODE_STRIDE + 1], p[i * NODE_STRIDE + 2]];
  const distance = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  const before = positions();
  const start = at(before, hub);
  const fixed = new Float32Array(n * NODE_STRIDE).fill(Number.NaN);
  if (style.globalHeat > 0) adapter.setAlpha(style.globalHeat, style.globalHeat);
  if (style.localHeat) adapter.setLocalHeatSources([hub]);
  for (let t = 1; t <= DRAG_TICKS; t += 1) {
    fixed[hub * NODE_STRIDE] = start[0] + (DRAG_DISTANCE * t) / DRAG_TICKS;
    fixed[hub * NODE_STRIDE + 1] = start[1];
    fixed[hub * NODE_STRIDE + 2] = start[2];
    adapter.applyConstraints(fixed);
    adapter.tick(1);
  }
  const atRelease = positions();

  // Release: unpin (and hold), cool the global heat, let the local heat decay, flick.
  fixed[hub * NODE_STRIDE] = Number.NaN;
  fixed[hub * NODE_STRIDE + 1] = Number.NaN;
  fixed[hub * NODE_STRIDE + 2] = Number.NaN;
  if (style.hold) fixed[hub * NODE_STRIDE + 3] = HELD_CONSTRAINT_FLAG;
  adapter.applyConstraints(fixed);
  adapter.setAlphaTarget(0);
  if (style.localHeat) adapter.setLocalHeatSources([]);
  if (style.releaseSpeed > 0) adapter.applyImpulse([hub], [style.releaseSpeed, 0, 0]);

  let glide = 0;
  let maxStep = 0;
  let settledAfter = -1;
  let previous = atRelease;
  for (let t = 1; t <= 600; t += 1) {
    adapter.tick(1);
    const current = positions();
    glide = Math.max(glide, at(current, hub)[0] - at(atRelease, hub)[0]);
    let step = 0;
    for (let i = 0; i < n; i += 1) step = Math.max(step, distance(at(current, i), at(previous, i)));
    maxStep = Math.max(maxStep, step);
    if (settledAfter < 0 && t > 5 && step < 0.2) settledAfter = t;
    previous = current;
  }
  adapter.dispose();

  const mean = (indices: number[], f: (i: number) => number) =>
    indices.reduce((sum, i) => sum + f(i), 0) / indices.length;
  return {
    /** How far (x) the hub's leaves came along with the 300-unit drag. */
    leavesFollowed: mean(leaves, (i) => atRelease[i * NODE_STRIDE] - before[i * NODE_STRIDE]),
    /** How far the far cluster drifted during the drag. */
    farDrift: mean(far, (i) => distance(at(atRelease, i), at(before, i))),
    /** How far past the release point the hub glided (inertia). */
    glide,
    /** The largest single-tick move of any node after release. */
    maxStepAfterRelease: maxStep,
    /** Ticks until nothing moves more than 0.2 units per tick. */
    settledAfter,
  };
};

describe("dragging a hub feels physical (#67)", () => {
  const before = dragHub(OLD_DRAG);
  const after = dragHub(NEW_DRAG);

  it("the far side of the scene stays calm while the hub is dragged", () => {
    // Measured: about 37.7 → 9.3 units with #67's low global heat, and 0 since the drag
    // leaves the global alpha alone (#109).
    expect(after.farDrift).toBeLessThan(before.farDrift / 2.5);
  });

  it("the hub's own leaves still come along with it", () => {
    // Measured: about 120 → 115 of the 300-unit drag.
    expect(after.leavesFollowed).toBeGreaterThan(before.leavesFollowed * 0.85);
  });

  it("a flick glides on past the release point, where it used to stop dead", () => {
    // Measured: 0 → 30 units (held, it keeps all of its momentum: 20 × 0.6 / 0.4).
    expect(before.glide).toBeLessThan(1);
    expect(after.glide).toBeGreaterThan(10);
  });

  it("nothing explodes and the scene settles sooner", () => {
    // Measured: the largest step is the flicked hub itself (12 units);
    // settling takes about 97 → 57 ticks.
    expect(after.maxStepAfterRelease).toBeLessThan(25);
    expect(after.settledAfter).toBeGreaterThan(0);
    expect(after.settledAfter).toBeLessThan(before.settledAfter);
  });
});
