/** Perf gate: envelope is 5k nodes desktop / 1k mobile at 30Hz, checked as a ratchet
 *  floor with CI margin (<15 t/s fails, 15-30 warns, >=30 meets envelope). Don't tune
 *  theta/distanceMax here; charge already runs Barnes-Hut theta(1.5). */
import { describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type {
  WorkerForceLayerSpec,
  WorkerReheat,
  WorkerRuntimeData,
} from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import { createSimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  resolvePresetForceSpecs,
} from "@/features/scene/graph/simulation/domain/presets";
import type {
  SimulationLink,
  SimulationNode,
} from "@/features/scene/graph/simulation/state";

const NODE_COUNT = 5_000;
const LINK_COUNT = 8_000;
const CAPTURED_BY_SINK = 200;
const FAIL_FLOOR_TPS = 15;
const ENVELOPE_TPS = 30;
/**
 * Fail floor for the default-preset cases (#66 fix round 1), higher than the
 * legacy 15 but deliberately below the 30Hz envelope. Measured on the dev
 * machine: 5k nodes 39-42 t/s alone and 29-33 under full-suite contention;
 * 2k nodes 53-55 alone and about 51 under contention. 20 fails a regression
 * that roughly halves the 5k rate while leaving about a third of headroom for
 * a loaded CI runner; a floor of 30 would flake at 5k under contention. The
 * envelope stays a warning. The legacy case keeps 15: it measures 20-22 t/s
 * under contention, so a higher floor would flake there.
 */
const DEFAULT_PRESET_FAIL_FLOOR_TPS = 20;
const NODE_STRIDE = 4;

/**
 * #67 fix round: a single 120-tick sample, timed once, is fragile under
 * ORDINARY same-package test concurrency — not just heavy cross-lane load.
 * The #67 review reproduced 17.0/12.5 t/s against the 20/15 floors above by
 * running just this directory plus `NodeDragHandler.test.ts` together (one
 * `vitest run`, no other lanes involved), vs. 30.2/19.3 t/s re-running this
 * file alone right after on the same machine. A single window can't tell "the
 * code got slower" apart from "a sibling perf-class file in this same
 * directory happened to be running at the same moment".
 *
 * Fix: warm up, then time several short windows and keep the BEST one. A real
 * regression caps the per-tick cost of EVERY window equally (it's a property
 * of the code, not the clock), so it still shows up in the best window; a
 * transient stall from a concurrently-scheduled sibling file (this suite
 * isn't `.concurrent`, so the contention is cross-process, not intra-file)
 * usually only depresses SOME windows, which taking the best discards. Median
 * would still be dragged down whenever more than half the windows overlap a
 * sibling file's run, which is exactly the failure mode being fixed.
 *
 * Isolating the file from the rest of the suite (a dedicated `--pool`/project
 * so it never shares a worker with another perf-class file) would also
 * address this, but needs a vite.config.mts change outside this file's lane,
 * and an env-gated project would have to be skipped — not run and green — in
 * the exact combined command this fix is gated on, which defeats the point.
 * Four 30-tick windows (same total 120-tick budget as the old single sample,
 * plus a slightly longer 10-tick warm-up) is the smaller move, stays entirely
 * inside this file, and was enough in practice: re-running the reproduction
 * command repeatedly here no longer drops below the floors (see the fix
 * report for the samples).
 */
const WARMUP_TICKS = 10;
const WINDOW_TICKS = 30;
const WINDOW_COUNT = 4;

/** Ticks/sec: best of `WINDOW_COUNT` timed windows after a warm-up (see above). */
const measureBestTicksPerSec = (
  tick: (count: number) => void,
): { bestTicksPerSec: number; samples: number[] } => {
  tick(WARMUP_TICKS);
  const samples: number[] = [];
  for (let w = 0; w < WINDOW_COUNT; w += 1) {
    const start = performance.now();
    tick(WINDOW_TICKS);
    const elapsedMs = performance.now() - start;
    samples.push(WINDOW_TICKS / (elapsedMs / 1000));
  }
  return { bestTicksPerSec: Math.max(...samples), samples };
};

/** Deterministic pseudo-random in [0, 1), Weyl-sequence hash, no Math.random. */
const det01 = (i: number, salt: number): number => {
  let h = (i * 2654435761 + salt * 40503) >>> 0;
  h ^= h >>> 15;
  h = (h * 2246822519) >>> 0;
  h ^= h >>> 13;
  return h / 0x100000000;
};

const nodeId = (i: number) => `bench-node-${i}`;

const buildGraph = (nodeCount = NODE_COUNT, linkCount = LINK_COUNT) => {
  const nodes = Array.from({ length: nodeCount }, (_, i) => ({
    id: nodeId(i),
    x: (det01(i, 1) - 0.5) * 2_000,
    y: (det01(i, 2) - 0.5) * 2_000,
    z: (det01(i, 3) - 0.5) * 2_000,
    vx: 0,
    vy: 0,
    vz: 0,
  })) as unknown as SimulationNode[];

  const links: SimulationLink[] = [];
  for (let i = 0; i < linkCount; i += 1) {
    const source = i % nodeCount;
    let target = Math.floor(det01(i, 7) * nodeCount);
    if (target === source) target = (target + 1) % nodeCount;
    links.push({
      id: `bench-link-${i}`,
      source: nodeId(source),
      target: nodeId(target),
    } as unknown as SimulationLink);
  }
  return { nodes, links };
};

const buildRuntime = (nodeCount = NODE_COUNT): WorkerRuntimeData => {
  const nodeScales = new Float32Array(nodeCount).fill(1);
  const clusterTargets = new Float32Array(nodeCount * NODE_STRIDE);
  // One semantic sink capturing the first 200 nodes with strong influence,
  // plus a rejected band right behind it (negative influence).
  const influence = new Float32Array(nodeCount);
  for (let i = 0; i < CAPTURED_BY_SINK; i += 1) influence[i] = 0.5 + det01(i, 11) * 0.5;
  for (let i = CAPTURED_BY_SINK; i < CAPTURED_BY_SINK * 2; i += 1) {
    influence[i] = -(0.2 + det01(i, 13) * 0.5);
  }
  return {
    dimensionality: 3,
    nodeScales,
    clusterTargets,
    semanticInfluences: { "bench-sink": influence },
  };
};

/** The default force-mode pipeline (values from presets.ts base specs). */
const buildSpecs = (): WorkerForceLayerSpec[] => [
  { id: "link", type: FORCE_TYPES.LINK, enabled: true, executionTarget: "workerD3Adapter", params: { strength: 0.7, distance: 220 } },
  { id: "charge", type: FORCE_TYPES.CHARGE, enabled: true, executionTarget: "workerD3Adapter", params: { strength: -90, distanceMax: 320 } },
  { id: "collide", type: FORCE_TYPES.COLLIDE, enabled: true, executionTarget: "workerD3Adapter", params: { radiusBase: 12, strength: 0.9, iterations: 2 } },
  {
    id: "semanticSinks",
    type: FORCE_TYPES.SEMANTIC_SHELL_FIELD,
    enabled: true,
    executionTarget: "workerD3Adapter",
    params: {
      sinks: [
        {
          id: "bench-sink",
          position: { x: 400, y: 0, z: 0 },
          threshold01: 0.3,
          shell: { radius01: 0.08 },
        },
      ],
    },
  },
];

const quietReheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

describe("simulation perf gate (PX12)", () => {
  it(
    `sustains ≥ ${FAIL_FLOOR_TPS} ticks/sec (best of ${WINDOW_COUNT} windows) at ${NODE_COUNT} nodes / ${LINK_COUNT} links`,
    () => {
      const { nodes, links } = buildGraph();
      const layout = createSimulationBufferLayout({
        nodes,
        links,
        generation: 1,
        dimensionality: 3,
      });

      const adapter = new D3SimulationAdapter();
      adapter.initialize(layout, 3, { alpha: 0.3, alphaTarget: 0.05 });
      adapter.applyForcePlan({
        specs: buildSpecs(),
        runtime: buildRuntime(),
        registry: createWorkerForceRegistry(),
        runtimeSignature: "bench-sig",
        topologyGeneration: 1,
        reheat: quietReheat,
      });
      expect(adapter.nodeCount()).toBe(NODE_COUNT);

      const { bestTicksPerSec, samples } = measureBestTicksPerSec((count) => adapter.tick(count));

      console.info(
        `[PX12] ${NODE_COUNT} nodes / ${LINK_COUNT} links: best of [${samples
          .map((s) => s.toFixed(1))
          .join(", ")}] ticks/sec → ${bestTicksPerSec.toFixed(1)}`,
      );
      if (bestTicksPerSec < ENVELOPE_TPS) {
        console.warn(
          `[PX12] tick rate ${bestTicksPerSec.toFixed(1)}/s is below the ratified ` +
            `${ENVELOPE_TPS}Hz envelope (still above the ${FAIL_FLOOR_TPS}/s fail floor).`,
        );
      }
      expect(bestTicksPerSec).toBeGreaterThanOrEqual(FAIL_FLOOR_TPS);

      adapter.dispose();
    },
    60_000,
  );
});

// Collide (2 iterations) dominates tick cost; cluster preset's collide (3
// iterations) runs borderline at envelope, revisit if the gate starts warning.

/**
 * The default preset's REAL worker pipeline (#66), resolved from presets.ts
 * through the production plan builder, with the same semantic sink load as
 * above. Its many-body charge has `maxNodes: 2000`, so the two cases bracket
 * the gate: at the 5k envelope the charge is off, and at exactly 2k it runs
 * at theta 0.9 (its most expensive admitted size).
 */
const defaultPresetLayers = (): WorkerForceLayerSpec[] => {
  const preset = BUILT_IN_PRESETS.find((candidate) => candidate.id === DEFAULT_SIMULATION_PRESET_ID)!;
  const sinkParams = buildSpecs().find((spec) => spec.id === "semanticSinks")!.params;
  return buildSimulationPlan({
    generation: 1,
    specs: resolvePresetForceSpecs(preset, null, 3),
  }).workerLayers.map((layer) =>
    layer.id === "semanticSinks" ? { ...layer, params: sinkParams } : layer,
  );
};

const measureTicksPerSec = (nodeCount: number, linkCount: number) => {
  const { nodes, links } = buildGraph(nodeCount, linkCount);
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 3, { alpha: 0.3, alphaTarget: 0.05 });
  adapter.applyForcePlan({
    specs: defaultPresetLayers(),
    runtime: buildRuntime(nodeCount),
    registry: createWorkerForceRegistry(),
    runtimeSignature: "bench-default-sig",
    topologyGeneration: 1,
    reheat: quietReheat,
  });
  const { bestTicksPerSec, samples } = measureBestTicksPerSec((count) => adapter.tick(count));
  adapter.dispose();
  console.info(
    `[PX12 default preset] ${nodeCount} nodes / ${linkCount} links: best of [${samples
      .map((s) => s.toFixed(1))
      .join(", ")}] ticks/sec → ${bestTicksPerSec.toFixed(1)}`,
  );
  if (bestTicksPerSec < ENVELOPE_TPS) {
    console.warn(
      `[PX12 default preset] ${bestTicksPerSec.toFixed(1)}/s is below the ${ENVELOPE_TPS}Hz envelope.`,
    );
  }
  return bestTicksPerSec;
};

describe("simulation perf gate, default preset pipeline (#66)", () => {
  it(
    `sustains ≥ ${DEFAULT_PRESET_FAIL_FLOOR_TPS} ticks/sec (best of ${WINDOW_COUNT} windows) at ${NODE_COUNT} nodes (charge gated off above 2,000)`,
    () => {
      expect(measureTicksPerSec(NODE_COUNT, LINK_COUNT)).toBeGreaterThanOrEqual(
        DEFAULT_PRESET_FAIL_FLOOR_TPS,
      );
    },
    60_000,
  );

  it(
    `sustains ≥ ${DEFAULT_PRESET_FAIL_FLOOR_TPS} ticks/sec (best of ${WINDOW_COUNT} windows) at 2,000 nodes (charge on, theta 0.9)`,
    () => {
      expect(measureTicksPerSec(2_000, 3_200)).toBeGreaterThanOrEqual(
        DEFAULT_PRESET_FAIL_FLOOR_TPS,
      );
    },
    60_000,
  );
});

/**
 * A big imported graph: a 64 MB Graphify file of a monorepo is 35,571 nodes and 96,205
 * links. Above 2,000 nodes collide is the only force that holds nodes apart, and d3-force-3d's
 * octree collide (an array allocated per visited cell) held such a scene at 2 to 6 ticks a second
 * in Force and Tree. The grid collide (`forces/gridCollideForce.ts`) runs it at 25 to 60. This
 * case packs 30k nodes as densely as a settled Force layout of that file, where every node
 * touches several others, and fails a return to the octree's rate.
 */
/** Three times the octree's rate here, and a third of the grid's, so a loaded runner stays green. */
const BIG_GRAPH_FAIL_FLOOR_TPS = 8;

describe("simulation perf gate, a big imported graph", () => {
  it(
    `sustains ≥ ${BIG_GRAPH_FAIL_FLOOR_TPS} ticks/sec (best of ${WINDOW_COUNT} windows) with 30,000 crowded nodes`,
    () => {
      const nodeCount = 30_000;
      const { nodes, links } = buildGraph(nodeCount, 60_000);
      // A cube where the collide radii (14) overlap as in the settled Force layout.
      const side = 28 * Math.cbrt(nodeCount) * 0.8;
      nodes.forEach((node, i) => {
        const body = node as unknown as { x: number; y: number; z: number };
        body.x = (det01(i, 1) - 0.5) * side;
        body.y = (det01(i, 2) - 0.5) * side;
        body.z = (det01(i, 3) - 0.5) * side;
      });
      const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
      const adapter = new D3SimulationAdapter();
      adapter.initialize(layout, 3, { alpha: 0.3, alphaTarget: 0.05 });
      adapter.applyForcePlan({
        specs: defaultPresetLayers(),
        runtime: buildRuntime(nodeCount),
        registry: createWorkerForceRegistry(),
        runtimeSignature: "bench-big-sig",
        topologyGeneration: 1,
        reheat: quietReheat,
      });
      const { bestTicksPerSec, samples } = measureBestTicksPerSec((count) => adapter.tick(count));
      adapter.dispose();
      console.info(
        `[big graph] ${nodeCount} crowded nodes: best of [${samples.map((s) => s.toFixed(1)).join(", ")}] ticks/sec → ${bestTicksPerSec.toFixed(1)}`,
      );
      expect(bestTicksPerSec).toBeGreaterThanOrEqual(BIG_GRAPH_FAIL_FLOOR_TPS);
    },
    120_000,
  );
});
