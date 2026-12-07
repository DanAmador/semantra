import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import type { GroupingKey } from "@/entities/query/model/grouping";
import { computeGroupingMembership } from "@/features/scene/derivation/groupings/groupingMembership";
import {
  createSimulationBufferLayout,
  type SimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { mergeForceSpecs } from "@/features/scene/graph/simulation/domain/forceEngine/mergeForceSpecs";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { buildClusterLayout, getClusterMetaParamsFromSpecs } from "@/features/scene/graph/simulation/lib/clusterLayout";
import {
  clusterCohesionContribution,
  cohesionScale,
} from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import { packGroupDiscTargets } from "@/features/scene/graph/simulation/lib/hierarchy/groupAnchors";
import { getTreeLayoutMetaFromSpecs } from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { buildLinkWeights, groupLinkHolding } from "@/features/scene/graph/simulation/lib/linkWeights";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

/**
 * #116: the Cluster preset lays out by the Groups the territories draw, each Group filling its
 * own disc, links between Groups leaning instead of dragging, so each territory stays one compact
 * region. Run on the real worker adapter with the Cluster preset's real plan on the shipped
 * Graphify sample, against what Cluster did before (each top-level Group a ball on a sphere,
 * every link pulling alike).
 */
const SAMPLE = readAsDropped(
  JSON.parse(
    readFileSync(
      new URL("../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
      "utf8",
    ),
  ),
).payload;

const NODE_STRIDE = 4;
/** Five seconds at the worker's fixed 1/60 s step. */
const SETTLE_TICKS = 300;

interface Vec { x: number; y: number; z: number }
type Positions = Map<string, Vec>;

const CLUSTER_SPECS = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "cluster")!, null, 3);
const FORCE_SPECS = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "force")!, null, 3);
/** The Groups are packed at the link rest length per unit, as `collectForceFrameInputs` packs them. */
const SPACING = getTreeLayoutMetaFromSpecs(CLUSTER_SPECS).minEdge;

const reheat: WorkerReheat = {
  currentMode: "cluster",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

const settle = (
  specs: ForceSpec[],
  targets: ReadonlyMap<string, Vec>,
  weights: ((layout: SimulationBufferLayout) => ReturnType<typeof buildLinkWeights>) | null,
): Positions => {
  const nodes = SAMPLE.nodes.map(
    (node) => ({ id: node.id, label: node.label, type: node.type, properties: node.properties }) as SimulationNode,
  );
  const links = SAMPLE.links.map(
    (link) => ({ id: link.id, source: link.source, target: link.target, type: link.type }) as unknown as SimulationLink,
  );
  // Start from a settled-looking Force seed, as a preset switch does.
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: new Map(),
    layoutMode: "force",
    forceSpecs: FORCE_SPECS,
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
  const clusterTargets = new Float32Array(layout.nodeIds.length * NODE_STRIDE);
  layout.nodeIds.forEach((id, index) => {
    const target = targets.get(id);
    if (target) clusterTargets.set([target.x, target.y, target.z], index * NODE_STRIDE);
  });
  const linkWeights = weights?.(layout) ?? null;
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 3, { alpha: 1, alphaTarget: 0 });
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation: 1, specs }).workerLayers,
    runtime: {
      dimensionality: 3,
      nodeScales: new Float32Array(layout.nodeIds.length).fill(1),
      clusterTargets,
      semanticInfluences: {},
      projectionFrame: null,
      ...(linkWeights ? { linkStrengths: linkWeights.strengths } : {}),
      ...(linkWeights?.distances ? { linkDistances: linkWeights.distances } : {}),
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: "cluster",
    topologyGeneration: 1,
    reheat,
  });
  adapter.tick(SETTLE_TICKS);
  const buffer = new Float32Array(layout.nodeIds.length * NODE_STRIDE);
  adapter.writePositions(buffer);
  adapter.dispose();
  return new Map(
    layout.nodeIds.map((id, index) => [
      id,
      { x: buffer[index * NODE_STRIDE]!, y: buffer[index * NODE_STRIDE + 1]!, z: buffer[index * NODE_STRIDE + 2]! },
    ]),
  );
};

/**
 * Territory purity: the share of a node's `k` nearest neighbours that sit in its own innermost
 * Group, averaged over the grouped nodes. Territories colour each pixel by its nearest node's
 * Group, so this is how much of each territory is its own.
 */
const purity = (positions: Positions, leafOf: (id: string) => string | undefined, k: number) => {
  const grouped = [...positions].filter(([id]) => leafOf(id) !== undefined);
  let total = 0;
  for (const [id, p] of grouped) {
    const nearest = grouped
      .filter(([other]) => other !== id)
      .map(([other, q]) => [(p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2, other] as const)
      .sort((a, b) => a[0] - b[0])
      .slice(0, k);
    total += nearest.filter(([, other]) => leafOf(other) === leafOf(id)).length / k;
  }
  return total / grouped.length;
};

const scenario = (keys: GroupingKey[]) => {
  const membership = computeGroupingMembership(SAMPLE, keys).membership;
  const leafOf = (id: string) => membership.get(id)?.at(-1);
  const ungrouped = SAMPLE.nodes.filter((node) => !membership.has(node.id)).map((node) => node.id);
  const targets = packGroupDiscTargets(membership, SPACING, ungrouped);
  const specsAt = (cohesion01: number) =>
    mergeForceSpecs(CLUSTER_SPECS, [
      clusterCohesionContribution({
        specs: CLUSTER_SPECS,
        scale: cohesionScale(cohesion01),
        grouped: true,
        dimensionality: 3,
      })!,
    ]);
  const weights = (layout: SimulationBufferLayout) =>
    buildLinkWeights(
      layout,
      groupLinkHolding({ key: "groups", groupOf: (id) => leafOf(id) ?? null, targets, minRest: SPACING }),
    );
  // Before #116: each top-level Group a ball on a sphere, every link pulling alike.
  const before = () =>
    settle(
      CLUSTER_SPECS,
      buildClusterLayout({
        nodes: SAMPLE.nodes,
        getNodeId: (node) => node.id,
        getKind: (node) => membership.get(node.id)?.[0] ?? null,
        meta: getClusterMetaParamsFromSpecs(CLUSTER_SPECS),
      }).positionsByNodeId,
      null,
    );
  const after = (cohesion01 = 0.5) => settle(specsAt(cohesion01), targets, weights);
  return { leafOf, targets, before, after };
};

const medianDrift = (positions: Positions, targets: ReadonlyMap<string, Vec>) => {
  const drifts = [...positions]
    .map(([id, p]) => {
      const t = targets.get(id)!;
      return Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);
    })
    .sort((a, b) => a - b);
  return drifts[drifts.length >> 1]!;
};

describe("Cluster lays out by the Groups the territories draw (#116)", () => {
  it("group by folder: one compact region per folder, where the folders' shared top made one blob", () => {
    const { leafOf, before, after } = scenario([{ kind: "folder" }]);
    // Measured: 1.00 against 0.30 (every folder sits under `src`, one ball before).
    expect(purity(after(), leafOf, 1)).toBeGreaterThan(0.95);
    expect(purity(before(), leafOf, 1)).toBeLessThan(0.5);
  });

  it("group by folder then community: each of the 49 nested regions stays its own", () => {
    const { leafOf, before, after } = scenario([{ kind: "folder" }, { kind: "field", field: "community" }]);
    const settled = after();
    // Measured: 0.98 and 0.87, against 0.08 and 0.08.
    expect(purity(settled, leafOf, 1)).toBeGreaterThan(0.9);
    expect(purity(settled, leafOf, 5)).toBeGreaterThan(0.8);
    expect(purity(before(), leafOf, 1)).toBeLessThan(0.2);
  });

  it("the cohesion knob holds members closer to their spot in their Group as it tightens", () => {
    const { targets, after } = scenario([{ kind: "field", field: "community" }]);
    // Measured median drift: 146 loose, 99 at the default, 82 tight (world units).
    const loose = medianDrift(after(0), targets);
    const middle = medianDrift(after(0.5), targets);
    const tight = medianDrift(after(1), targets);
    expect(middle).toBeLessThan(loose);
    expect(tight).toBeLessThan(middle);
  });
});
