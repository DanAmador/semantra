/** Perf check for #116 at the owner's big CAD model's size (about 4,800 parts and 11,000 links):
 *  per-link strength must cost a tick nothing (d3 reads the shares once, at creation), and the
 *  main-thread builds (packed Group targets, link shares) must stay one-off and small. */
import { describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat, WorkerRuntimeData } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import { createSimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { mergeForceSpecs } from "@/features/scene/graph/simulation/domain/forceEngine/mergeForceSpecs";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import {
  clusterCohesionContribution,
  cohesionScale,
} from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import { packGroupDiscTargets } from "@/features/scene/graph/simulation/lib/hierarchy/groupAnchors";
import { buildLinkWeights, groupLinkHolding, treeLinkHolding } from "@/features/scene/graph/simulation/lib/linkWeights";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";

const NODE_COUNT = 4_800;
const GROUP_SIZE = 24;
const LINK_COUNT = 11_000;
const NODE_STRIDE = 4;
const SPACING = 270;
const WARMUP_TICKS = 5;
const WINDOW_TICKS = 20;
const WINDOW_COUNT = 4;

/** Deterministic pseudo-random in [0, 1), no Math.random. */
const det01 = (i: number, salt: number): number => {
  let h = (i * 2654435761 + salt * 40503) >>> 0;
  h ^= h >>> 15;
  h = (h * 2246822519) >>> 0;
  h ^= h >>> 13;
  return h / 0x100000000;
};

const nodeId = (i: number) => `part-${i}`;
const groupOf = (i: number) => `assembly-${Math.floor(i / GROUP_SIZE)}`;

/** 200 assemblies of 24 parts; three in five links inside an assembly, the rest across. */
const buildModel = () => {
  const nodes = Array.from({ length: NODE_COUNT }, (_, i) => ({
    id: nodeId(i),
    x: (det01(i, 1) - 0.5) * 4_000,
    y: (det01(i, 2) - 0.5) * 4_000,
    z: (det01(i, 3) - 0.5) * 4_000,
    vx: 0,
    vy: 0,
    vz: 0,
  })) as unknown as SimulationNode[];
  const links: SimulationLink[] = [];
  for (let i = 0; i < LINK_COUNT; i += 1) {
    const source = i % NODE_COUNT;
    const inside = det01(i, 5) < 0.6;
    const base = Math.floor(source / GROUP_SIZE) * GROUP_SIZE;
    let target = inside ? base + Math.floor(det01(i, 7) * GROUP_SIZE) : Math.floor(det01(i, 7) * NODE_COUNT);
    if (target === source) target = (target + 1) % NODE_COUNT;
    links.push({ id: `l${i}`, source: nodeId(source), target: nodeId(target), type: inside ? "contains" : "contact" } as unknown as SimulationLink);
  }
  const membership = new Map<string, string[]>();
  for (let i = 0; i < NODE_COUNT; i += 1) membership.set(nodeId(i), [groupOf(i)]);
  return { nodes, links, membership };
};

const time = <T>(run: () => T): { value: T; ms: number } => {
  const started = performance.now();
  const value = run();
  return { value, ms: performance.now() - started };
};

const bestTicksPerSec = (tick: (count: number) => void): number => {
  tick(WARMUP_TICKS);
  let best = 0;
  for (let w = 0; w < WINDOW_COUNT; w += 1) {
    const started = performance.now();
    tick(WINDOW_TICKS);
    best = Math.max(best, WINDOW_TICKS / ((performance.now() - started) / 1000));
  }
  return best;
};

const reheat: WorkerReheat = {
  currentMode: "cluster",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

describe("group layouts at the big CAD model's size (#116)", () => {
  it(
    "builds targets and link shares once in a few milliseconds, and per-link strength costs a tick nothing",
    () => {
      const { nodes, links, membership } = buildModel();
      const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });

      const targets = time(() => packGroupDiscTargets(membership, SPACING));
      const groupShares = time(() =>
        buildLinkWeights(
          layout,
          groupLinkHolding({
            key: "groups",
            groupOf: (id) => membership.get(id)?.[0] ?? null,
            targets: targets.value,
            minRest: SPACING,
          }),
        ),
      );
      const parentOf = new Map([...membership].map(([id, path]) => [id, path[0]!]));
      const treeShares = time(() =>
        buildLinkWeights(
          layout,
          treeLinkHolding({
            key: "tree",
            parentOf,
            targets: targets.value,
            containment: new Set(["contains"]),
            minRest: 60,
          }),
        ),
      );

      const cluster = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "cluster")!, null, 3);
      const specs = mergeForceSpecs(cluster, [
        clusterCohesionContribution({ specs: cluster, scale: cohesionScale(0.5), grouped: true, dimensionality: 3 })!,
      ]);
      const clusterTargets = new Float32Array(NODE_COUNT * NODE_STRIDE);
      layout.nodeIds.forEach((id, index) => {
        const target = targets.value.get(id)!;
        clusterTargets.set([target.x, target.y, target.z], index * NODE_STRIDE);
      });
      const runtimeOf = (weighted: boolean): WorkerRuntimeData => ({
        dimensionality: 3,
        nodeScales: new Float32Array(NODE_COUNT).fill(1),
        clusterTargets,
        semanticInfluences: {},
        ...(weighted ? { linkStrengths: groupShares.value.strengths } : {}),
        ...(weighted && groupShares.value.distances ? { linkDistances: groupShares.value.distances } : {}),
      });
      const ticksPerSec = (weighted: boolean) => {
        const adapter = new D3SimulationAdapter();
        adapter.initialize(layout, 3, { alpha: 0.3, alphaTarget: 0.05 });
        const applied = time(() =>
          adapter.applyForcePlan({
            specs: buildSimulationPlan({ generation: 1, specs }).workerLayers,
            runtime: runtimeOf(weighted),
            registry: createWorkerForceRegistry(),
            runtimeSignature: weighted ? "weighted" : "uniform",
            topologyGeneration: 1,
            reheat,
          }),
        );
        const rate = bestTicksPerSec((count) => adapter.tick(count));
        adapter.dispose();
        return { rate, applyMs: applied.ms };
      };
      const uniform = ticksPerSec(false);
      const weighted = ticksPerSec(true);

      console.info(
        `[#116 bench] ${NODE_COUNT} nodes / ${LINK_COUNT} links / ${NODE_COUNT / GROUP_SIZE} Groups: ` +
          `targets ${targets.ms.toFixed(1)} ms, group shares ${groupShares.ms.toFixed(1)} ms, ` +
          `tree shares ${treeShares.ms.toFixed(1)} ms; Cluster plan applied in ${uniform.applyMs.toFixed(1)} ms ` +
          `(uniform) / ${weighted.applyMs.toFixed(1)} ms (per-link); ticks/sec ${uniform.rate.toFixed(1)} uniform, ` +
          `${weighted.rate.toFixed(1)} per-link`,
      );
      expect(groupShares.value.holding).toBeGreaterThan(0.5 * LINK_COUNT);
      expect(targets.ms).toBeLessThan(250);
      expect(groupShares.ms).toBeLessThan(250);
      expect(treeShares.ms).toBeLessThan(250);
      // The same work per tick: a regression that made per-link strength per-tick would halve it.
      expect(weighted.rate).toBeGreaterThan(0.7 * uniform.rate);
    },
    120_000,
  );
});
