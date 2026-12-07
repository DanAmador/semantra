import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import { useGraphStore } from "@/entities/brain/store";
import { groupingVocabularyFor } from "@/features/scene/derivation/groupings/activeGroupings";
import {
  createSimulationBufferLayout,
  type SimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  resolvePresetForceSpecs,
} from "@/features/scene/graph/simulation/domain/presets";
import { sceneHierarchyConfig } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import { GRAPHIFY_HIERARCHY_CONFIG } from "@/features/scene/graph/simulation/lib/hierarchy/deriveHierarchy";
import {
  buildTreeFrameLayout,
  getTreeLayoutMetaFromSpecs,
} from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import {
  buildLinkWeights,
  containmentRelationsOf,
  treeLinkHolding,
} from "@/features/scene/graph/simulation/lib/linkWeights";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

/**
 * The shipped Graphify sample in Tree mode, on the real worker adapter and the Tree preset's
 * real force plan: physics (x/y/z anchors, per-link strength, collide) must keep the tree
 * readable, and must organise a settled Force layout into the tree within about 2 s.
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
/** The worker's fixed step is 1/60 s. */
const TWO_SECONDS = 120;

interface Position {
  x: number;
  y: number;
  z: number;
}

const sampleNodes = () =>
  SAMPLE.nodes.map(
    (node) => ({ id: node.id, label: node.label, type: node.type, properties: node.properties }) as SimulationNode,
  );
const sampleLinks = SAMPLE.links.map(
  (link) => ({ id: link.id, source: link.source, target: link.target, type: link.type }) as unknown as SimulationLink,
);

const presetSpecs = (id: string) =>
  resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === id)!, null, 3);
const TREE_SPECS = presetSpecs("tree");
const TREE_META = getTreeLayoutMetaFromSpecs(TREE_SPECS);
const TREE = buildTreeFrameLayout({
  nodes: sampleNodes(),
  links: sampleLinks,
  meta: TREE_META,
  config: GRAPHIFY_HIERARCHY_CONFIG,
});

const reheat = (currentMode: string): WorkerReheat => ({
  currentMode,
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
});

/**
 * Tree mode's per-link strength, as the main thread builds it (#116): the tree's edges and the
 * containment links the scene's vocabulary names hold at their tree lengths, the rest lean.
 */
const treeLinkWeights = (layout: SimulationBufferLayout) =>
  buildLinkWeights(
    layout,
    treeLinkHolding({
      key: "tree",
      parentOf: TREE.hierarchy.parentOf,
      targets: TREE.layout.targets,
      containment: containmentRelationsOf(groupingVocabularyFor(useGraphStore.getState().brain).relations),
      minRest: TREE_META.minEdge,
    }),
  );

/**
 * Posts a force plan the way the main thread does: Tree mode's targets ride `clusterTargets`,
 * and its per-link strength `linkStrengths` and `linkDistances`.
 */
const applyPlan = (
  adapter: D3SimulationAdapter,
  layout: SimulationBufferLayout,
  specs: ForceSpec[],
  mode: string,
) => {
  const { nodeIds } = layout;
  const weights = mode === "tree" ? treeLinkWeights(layout) : null;
  const clusterTargets = new Float32Array(nodeIds.length * NODE_STRIDE);
  if (mode === "tree") {
    nodeIds.forEach((id, index) => {
      const target = TREE.layout.targets.get(id)!;
      clusterTargets[index * NODE_STRIDE] = target.x;
      clusterTargets[index * NODE_STRIDE + 1] = target.y;
      clusterTargets[index * NODE_STRIDE + 2] = target.z;
    });
  }
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation: 1, specs }).workerLayers,
    runtime: {
      dimensionality: 3,
      nodeScales: new Float32Array(nodeIds.length).fill(1),
      clusterTargets,
      semanticInfluences: {},
      projectionFrame: null,
      ...(weights ? { linkStrengths: weights.strengths } : {}),
      ...(weights?.distances ? { linkDistances: weights.distances } : {}),
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: mode,
    topologyGeneration: 1,
    reheat: reheat(mode),
  });
};

const readPositions = (adapter: D3SimulationAdapter, nodeIds: readonly string[]) => {
  const buffer = new Float32Array(nodeIds.length * NODE_STRIDE);
  adapter.writePositions(buffer);
  return new Map<string, Position>(
    nodeIds.map((id, index) => [
      id,
      {
        x: buffer[index * NODE_STRIDE],
        y: buffer[index * NODE_STRIDE + 1],
        z: buffer[index * NODE_STRIDE + 2],
      },
    ]),
  );
};

const distance = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * Share of nodes inside their parent's subtree sphere: each subtree still reads as one. The
 * root's own children are left out, since the root's sphere holds everything.
 */
const shareInsideParentSphere = (positions: Map<string, Position>) => {
  let inside = 0;
  let counted = 0;
  for (const [id, position] of positions) {
    const parent = TREE.hierarchy.parentOf.get(id)!;
    if (parent === TREE.hierarchy.rootId) continue;
    counted += 1;
    const radius = TREE.layout.subtreeRadius.get(parent)!;
    if (distance(position, TREE.layout.centreOf.get(parent)!) <= radius) inside += 1;
  }
  return inside / counted;
};

/** How far nodes sit from their tree targets, sorted ascending. */
const driftsFromTargets = (positions: Map<string, Position>) =>
  [...positions]
    .map(([id, position]) => distance(position, TREE.layout.targets.get(id)!))
    .sort((a, b) => a - b);

/**
 * How far the tree's own edges (a node and its node parent) sit from the length the tree gives
 * them, as a mean share of that length: 0 is the tree exactly, physics holding it.
 */
const treeEdgeStretch = (positions: Map<string, Position>) => {
  let total = 0;
  let count = 0;
  for (const [id, parent] of TREE.hierarchy.parentOf) {
    const a = positions.get(id);
    const b = positions.get(parent);
    if (!a || !b) continue;
    const length = distance(TREE.layout.targets.get(id)!, TREE.layout.targets.get(parent)!);
    if (length <= 0) continue;
    total += Math.abs(distance(a, b) - length) / length;
    count += 1;
  }
  return total / count;
};

const quantile = (sorted: readonly number[], share: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];

describe("Tree mode on the shipped Graphify sample", () => {
  // Tree mode seeds new nodes at the tree the Scene suggests with nothing arranging (#119), which
  // it reads off the brain: the sample is in it, as in the app.
  beforeAll(async () => {
    useGraphStore.getState().resetScene();
    await useGraphStore.getState().ingest(
      {
        nodes: SAMPLE.nodes.map((node) => ({ ...node, label: node.label ?? null, type: node.type ?? null })),
        links: SAMPLE.links.map((link) => ({ ...link, id: link.id ?? null, type: link.type ?? null })),
      },
      { sourceId: "sample" },
    );
  });
  afterAll(() => useGraphStore.getState().resetScene());

  it("opens as a tree: seeded at its targets, it stays a readable tree once physics settles it", () => {
    expect(sceneHierarchyConfig()).toEqual(GRAPHIFY_HIERARCHY_CONFIG);
    const nodes = sampleNodes();
    initializeSimulationNodePositions({
      nodes,
      links: sampleLinks,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "tree",
      forceSpecs: TREE_SPECS,
    });
    const layout = createSimulationBufferLayout({ nodes, links: sampleLinks, generation: 1, dimensionality: 3 });
    const adapter = new D3SimulationAdapter();
    // A fresh load reheats to at most 0.4 (computeStructureHeat).
    adapter.initialize(layout, 3, { alpha: 0.4, alphaTarget: 0 });
    applyPlan(adapter, layout, TREE_SPECS, "tree");
    adapter.tick(TWO_SECONDS);
    const positions = readPositions(adapter, layout.nodeIds);
    adapter.dispose();

    const drifts = driftsFromTargets(positions);
    // Cross-links (calls, imports, references) lean on the tree without pulling it apart:
    // most nodes stay in their parent's subtree, and nine in ten within one edge of their
    // target. Measured with per-link strength (#116): 0.95 inside, median drift 5.3, 90% 44.
    expect(shareInsideParentSphere(positions)).toBeGreaterThanOrEqual(0.9);
    expect(quantile(drifts, 0.5)).toBeLessThan(TREE_META.minEdge / 10);
    expect(quantile(drifts, 0.9)).toBeLessThan(TREE_META.minEdge);
    // The tree's own links hold it at its lengths (#116): measured 0.04, against 0.12 when every
    // link shared one weak strength.
    expect(treeEdgeStretch(positions)).toBeLessThan(0.06);
  });

  it("switching from a settled Force layout organises the graph into the tree within about 2 s", () => {
    const nodes = sampleNodes();
    const forceSpecs = presetSpecs(DEFAULT_SIMULATION_PRESET_ID);
    initializeSimulationNodePositions({
      nodes,
      links: sampleLinks,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "force",
      forceSpecs,
    });
    const layout = createSimulationBufferLayout({ nodes, links: sampleLinks, generation: 1, dimensionality: 3 });
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layout, 3, { alpha: 1, alphaTarget: 0 });
    applyPlan(adapter, layout, forceSpecs, "force");
    adapter.tick(300);
    const before = shareInsideParentSphere(readPositions(adapter, layout.nodeIds));

    // The preset switch: the new plan, plus the origin-align impulse's warm-up (alpha 1,
    // held warm for about 0.6 s, then released).
    applyPlan(adapter, layout, TREE_SPECS, "tree");
    adapter.setAlpha(1, 0.7);
    adapter.tick(36);
    adapter.setAlphaTarget(0);
    adapter.tick(TWO_SECONDS - 36);
    const positions = readPositions(adapter, layout.nodeIds);
    adapter.dispose();

    expect(before).toBeLessThan(0.6);
    expect(shareInsideParentSphere(positions)).toBeGreaterThanOrEqual(0.9);
    expect(quantile(driftsFromTargets(positions), 0.9)).toBeLessThan(TREE_META.minEdge);
    expect(treeEdgeStretch(positions)).toBeLessThan(0.06);
  });
});
