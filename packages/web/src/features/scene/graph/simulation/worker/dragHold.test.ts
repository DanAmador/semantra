import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import type { Vector3Like } from "three";
import { describe, expect, it } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import type { WorkerReheat } from "./workerMessages";
import { createWorkerForceRegistry } from "./workerRegistry";

import { computeGroupingMembership } from "@/features/scene/derivation/groupings/groupingMembership";
import {
  createSimulationBufferLayout,
  HELD_CONSTRAINT_FLAG,
  NODE_STRIDE,
  type SimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { mergeForceSpecs } from "@/features/scene/graph/simulation/domain/forceEngine/mergeForceSpecs";
import { buildSimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { buildClusterLayout, getClusterMetaParamsFromSpecs } from "@/features/scene/graph/simulation/lib/clusterLayout";
import { forceArrangeContribution } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import {
  clusterCohesionContribution,
  cohesionScale,
} from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import { GRAPHIFY_HIERARCHY_CONFIG } from "@/features/scene/graph/simulation/lib/hierarchy/deriveHierarchy";
import {
  packGroupAnchors,
  packGroupDiscTargets,
} from "@/features/scene/graph/simulation/lib/hierarchy/groupAnchors";
import {
  buildTreeFrameLayout,
  getTreeLayoutMetaFromSpecs,
} from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import {
  buildLinkWeights,
  groupLinkHolding,
  treeLinkHolding,
  type LinkHolding,
} from "@/features/scene/graph/simulation/lib/linkWeights";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";

/**
 * #109 (audit M2): a dragged node stopped about 95 px short of where it was let go, and seconds
 * later the whole cluster shifted. Two causes, both on the worker side of a drag:
 *
 * - On release the node was set free, so its links, charge and (Cluster, Tree) its target pulled
 *   it most of the way back. It is now held: no force moves it, it keeps only the momentum of the
 *   throw, so it rests where it was put.
 * - The drag heated the whole Scene (alpha and alphaTarget 0.05 for the drag, cooling for about
 *   two seconds after it), and a layout that had stopped short of its balance went on settling,
 *   every node at once. A drag now heats only the dragged node's neighbourhood.
 *
 * Run on the real worker adapter with each preset's real plan on the shipped Graphify sample,
 * sending the messages the main thread sends for a drag: before (global heat, release free) and
 * now (local heat only, release held).
 */
const SAMPLE = readGraphFiles([
  {
    name: "graph.json",
    json: JSON.parse(
      readFileSync(new URL("../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8"),
    ),
  },
]).result.payload;

/** The layouts a drag is checked in: each preset, and a Grouping laying the Scene out. */
type Mode = "force" | "cluster" | "tree" | "cluster by folder" | "force arranged by community";

/** The drag: 150 units up and to the left over 0.75 s, at the worker's 60 ticks a second. */
const DRAG = { x: -106, y: 106 };
const DRAG_LENGTH = Math.hypot(DRAG.x, DRAG.y);
const DRAG_TICKS = 45;
/** Watched for five seconds after the release. */
const AFTER_TICKS = 300;
/** `DRAG_GLOBAL_HEAT` before #109: alpha and alphaTarget while a node was held. */
const OLD_DRAG_GLOBAL_HEAT = 0.05;
/** The node menu's soft release cools the drag's warm request about this many ticks later. */
const SOFT_RELEASE_TICKS = 5;

const specsOf = (id: string) => resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === id)!, null, 3);

const sampleNodes = () =>
  SAMPLE.nodes.map(
    (node) => ({ id: node.id, label: node.label, type: node.type, properties: node.properties }) as SimulationNode,
  );
const sampleLinks = () =>
  SAMPLE.links.map(
    (link) => ({ id: link.id, source: link.source, target: link.target, type: link.type }) as unknown as SimulationLink,
  );

const TREE_SPECS = specsOf("tree");
const TREE_META = getTreeLayoutMetaFromSpecs(TREE_SPECS);
const TREE = buildTreeFrameLayout({
  nodes: sampleNodes(),
  links: sampleLinks(),
  meta: TREE_META,
  config: GRAPHIFY_HIERARCHY_CONFIG,
});

const membershipOf = (keys: Parameters<typeof computeGroupingMembership>[1]) =>
  computeGroupingMembership(SAMPLE, keys).membership;
const ungroupedIn = (membership: ReadonlyMap<string, unknown>) =>
  SAMPLE.nodes.filter((node) => !membership.has(node.id)).map((node) => node.id);
/** The links inside one innermost Group hold the layout, the rest lean (#116). */
const groupHolding = (
  membership: ReadonlyMap<string, readonly string[]>,
  targets: ReadonlyMap<string, Vector3Like>,
  minRest: number,
) => groupLinkHolding({ key: "groups", groupOf: (id) => membership.get(id)?.at(-1) ?? null, targets, minRest });

interface Scenario {
  preset: "force" | "cluster" | "tree";
  specs: ForceSpec[];
  /** The x/y/z targets the main thread sends through `clusterTargets`, if any. */
  targets: ReadonlyMap<string, Vector3Like> | null;
  /** Which links hold the layout (#116), if not all alike. */
  holding: LinkHolding | null;
}

/** Each layout's plan, as `collectForceFrameInputs` builds it. */
const scenarioOf = (mode: Mode): Scenario => {
  if (mode === "tree") {
    return {
      preset: "tree",
      specs: TREE_SPECS,
      targets: TREE.layout.targets,
      holding: treeLinkHolding({
        key: "tree",
        parentOf: TREE.hierarchy.parentOf,
        targets: TREE.layout.targets,
        containment: new Set(["contains", "method"]),
        minRest: TREE_META.minEdge,
      }),
    };
  }
  if (mode === "cluster") {
    return {
      preset: "cluster",
      specs: specsOf("cluster"),
      targets: buildClusterLayout({
        nodes: sampleNodes(),
        getNodeId: (node) => String(node.id),
        getKind: (node) => String((node as { type?: string }).type ?? ""),
        meta: getClusterMetaParamsFromSpecs(specsOf("cluster")),
      }).positionsByNodeId,
      holding: null,
    };
  }
  if (mode === "cluster by folder") {
    // Cluster packs each Group into its own disc and holds the links inside a Group (#116).
    const specs = specsOf("cluster");
    const spacing = getTreeLayoutMetaFromSpecs(specs).minEdge;
    const membership = membershipOf([{ kind: "folder" }]);
    const targets = packGroupDiscTargets(membership, spacing, ungroupedIn(membership));
    return {
      preset: "cluster",
      specs: mergeForceSpecs(specs, [
        clusterCohesionContribution({ specs, scale: cohesionScale(0.5), grouped: true, dimensionality: 3 })!,
      ]),
      targets,
      holding: groupHolding(membership, targets, spacing),
    };
  }
  if (mode === "force arranged by community") {
    // Force with an Arrange Grouping pulls softly toward packed Group anchors (#124).
    const specs = specsOf("force");
    const spacing = getTreeLayoutMetaFromSpecs(specs).minEdge;
    const membership = membershipOf([{ kind: "field", field: "community" }]);
    const targets = packGroupAnchors(membership, spacing).anchorOfNode;
    return {
      preset: "force",
      specs: mergeForceSpecs(specs, [forceArrangeContribution(3)]),
      targets,
      holding: groupHolding(membership, targets, spacing),
    };
  }
  return { preset: "force", specs: specsOf("force"), targets: null, holding: null };
};

const reheat = (currentMode: string): WorkerReheat => ({
  currentMode,
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
});

/** Each mode's settled positions, computed once and shared by its tests. */
const settledPositions = new Map<Mode, Float32Array>();

/** A layout the worker has settled and stopped (alpha just under its floor), as a drag finds it. */
const settledScene = (mode: Mode) => {
  const nodes = sampleNodes();
  const links = sampleLinks();
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: new Map(),
    layoutMode: "force",
    forceSpecs: specsOf("force"),
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
  const { preset, specs, targets, holding } = scenarioOf(mode);
  const clusterTargets = new Float32Array(layout.nodeCount * NODE_STRIDE);
  if (targets) {
    layout.nodeIds.forEach((id, index) => {
      const target = targets.get(id);
      if (target) clusterTargets.set([target.x, target.y, target.z], index * NODE_STRIDE);
    });
  }
  const weights = holding ? buildLinkWeights(layout, holding) : null;
  const settled = settledPositions.get(mode);
  if (settled) {
    layout.positions.set(settled);
    layout.velocities.fill(0);
  }
  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, 3, { alpha: 1, alphaTarget: 0 });
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation: 1, specs }).workerLayers,
    runtime: {
      dimensionality: 3,
      nodeScales: new Float32Array(layout.nodeCount).fill(1),
      clusterTargets,
      semanticInfluences: {},
      projectionFrame: null,
      ...(weights ? { linkStrengths: weights.strengths } : {}),
      ...(weights?.distances ? { linkDistances: weights.distances } : {}),
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: mode,
    topologyGeneration: 1,
    reheat: reheat(preset),
  });
  if (!settled) {
    adapter.tick(600);
    const positions = new Float32Array(layout.nodeCount * NODE_STRIDE);
    adapter.writePositions(positions);
    settledPositions.set(mode, positions);
  }
  // The worker stops ticking once alpha falls under its floor.
  adapter.setAlpha(adapter.alphaMin() * 0.99, 0);
  return { adapter, layout };
};

type Vec = [number, number, number];
const positionsOf = (adapter: D3SimulationAdapter, layout: SimulationBufferLayout) => {
  const buffer = new Float32Array(layout.nodeCount * NODE_STRIDE);
  adapter.writePositions(buffer);
  return (index: number): Vec => [
    buffer[index * NODE_STRIDE]!,
    buffer[index * NODE_STRIDE + 1]!,
    buffer[index * NODE_STRIDE + 2]!,
  ];
};
const distance = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Link hops from `source` to every node (-1 when unreachable). */
const hopsFrom = (layout: SimulationBufferLayout, source: number) => {
  const neighbours: number[][] = Array.from({ length: layout.nodeCount }, () => []);
  for (let i = 0; i < layout.linkCount; i += 1) {
    const a = layout.links[i * 2]!;
    const b = layout.links[i * 2 + 1]!;
    neighbours[a]!.push(b);
    neighbours[b]!.push(a);
  }
  const hops = new Int32Array(layout.nodeCount).fill(-1);
  hops[source] = 0;
  let frontier = [source];
  for (let hop = 1; frontier.length > 0; hop += 1) {
    const next: number[] = [];
    for (const index of frontier) {
      for (const neighbour of neighbours[index]!) {
        if (hops[neighbour] !== -1) continue;
        hops[neighbour] = hop;
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return hops;
};

/** The most linked node (a hub), or a node with a single link (a leaf). */
const pickNode = (layout: SimulationBufferLayout, pick: "hub" | "leaf") => {
  const degree = new Array<number>(layout.nodeCount).fill(0);
  for (let i = 0; i < layout.linkCount * 2; i += 1) degree[layout.links[i]!]! += 1;
  const byDegree = [...degree.keys()].sort((a, b) => degree[b]! - degree[a]! || a - b);
  return pick === "hub" ? byDegree[0]! : byDegree.find((index) => degree[index] === 1)!;
};

/**
 * Drags one node and lets go, sending the worker what the main thread sends: `"before"` #109
 * (global drag heat, released free) or `"now"` (local heat only, released held).
 */
const dragAndDrop = (mode: Mode, pick: "hub" | "leaf", protocol: "before" | "now") => {
  const { adapter, layout } = settledScene(mode);
  const node = pickNode(layout, pick);
  const hops = hopsFrom(layout, node);
  const atStart = positionsOf(adapter, layout);
  const start = atStart(node);

  if (protocol === "before") {
    adapter.setAlpha(Math.max(adapter.alpha(), OLD_DRAG_GLOBAL_HEAT), OLD_DRAG_GLOBAL_HEAT);
  }
  adapter.setLocalHeatSources([node]);
  const fixed = new Float32Array(layout.nodeCount * NODE_STRIDE).fill(Number.NaN);
  for (let i = 0; i < layout.nodeCount; i += 1) fixed[i * NODE_STRIDE + 3] = 0;
  const offset = node * NODE_STRIDE;
  for (let t = 1; t <= DRAG_TICKS; t += 1) {
    fixed[offset] = start[0] + (DRAG.x * t) / DRAG_TICKS;
    fixed[offset + 1] = start[1] + (DRAG.y * t) / DRAG_TICKS;
    fixed[offset + 2] = start[2];
    fixed[offset + 3] = 1;
    adapter.applyConstraints(fixed);
    adapter.tick(1);
  }
  const drop: Vec = [fixed[offset]!, fixed[offset + 1]!, fixed[offset + 2]!];

  // Let go: unpinned, and now held; the neighbourhood's heat starts cooling.
  fixed[offset] = Number.NaN;
  fixed[offset + 1] = Number.NaN;
  fixed[offset + 2] = Number.NaN;
  fixed[offset + 3] = protocol === "now" ? HELD_CONSTRAINT_FLAG : 0;
  adapter.applyConstraints(fixed);
  adapter.setLocalHeatSources([]);
  adapter.tick(SOFT_RELEASE_TICKS);
  adapter.setAlphaTarget(0);
  adapter.tick(AFTER_TICKS - SOFT_RELEASE_TICKS);

  const atEnd = positionsOf(adapter, layout);
  adapter.dispose();
  const far = [...hops.keys()].filter((index) => hops[index] === -1 || hops[index]! > 3);
  const neighbours = [...hops.keys()].filter((index) => hops[index] === 1);
  const mean = (indices: number[], f: (index: number) => number) =>
    indices.reduce((sum, index) => sum + f(index), 0) / indices.length;
  return {
    /** How far the node ended up from where it was let go. */
    fromDrop: distance(atEnd(node), drop),
    /** How far, on average, the nodes more than three links away moved (drag and release). */
    farDrift: mean(far, (index) => distance(atEnd(index), atStart(index))),
    /** How far the node's own neighbours came along, on average. */
    neighboursFollowed: mean(neighbours, (index) => distance(atEnd(index), atStart(index))),
  };
};

describe("a dragged node stays where it is let go, and the rest of the Scene stays put (#109)", () => {
  it("documents the bug: freed on release and heated globally, the node went back and the layout drifted", () => {
    const force = dragAndDrop("force", "leaf", "before");
    const cluster = dragAndDrop("cluster", "leaf", "before");
    // The drag as the main thread sent it before #109, on this adapter. Measured: a leaf goes
    // back 81 of the 150 units in Force, and 126 in Cluster, where the nodes more than three
    // links away drift 90 units on average. On the adapter before #109 the same drag measured
    // 89 (the audit's 95 of 160 px), 146 and 54.
    expect(force.fromDrop).toBeGreaterThan(DRAG_LENGTH * 0.4);
    expect(cluster.fromDrop).toBeGreaterThan(DRAG_LENGTH * 0.8);
    expect(cluster.farDrift).toBeGreaterThan(20);
  }, 30_000);

  for (const mode of ["force", "cluster", "tree", "cluster by folder", "force arranged by community"] as const) {
    for (const pick of ["leaf", "hub"] as const) {
      it(`${mode}: a dropped ${pick} rests where it was let go, and far nodes do not move`, () => {
        const now = dragAndDrop(mode, pick, "now");
        // Measured: exactly on the drop point; far nodes move 0.001 to 0.4 units.
        expect(now.fromDrop).toBeLessThan(0.5);
        expect(now.farDrift).toBeLessThan(1);
        // Its neighbours still come along with it (#67). Measured: 32 to 156 units.
        expect(now.neighboursFollowed).toBeGreaterThan(20);
      }, 30_000);
    }
  }
});

/**
 * Real places is the one preset whose description promises the opposite: "a dragged node
 * springs back" to the place its file gives it. It is released free, and its own heat brings it
 * home, still without moving anything far away.
 */
describe("Real places: a dropped node springs back to its place (#109)", () => {
  it("returns home without a global reheat", () => {
    const nodes = sampleNodes();
    const links = sampleLinks();
    initializeSimulationNodePositions({
      nodes,
      links,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "force",
      forceSpecs: specsOf("force"),
    });
    const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
    // Each node's place is where it already sits.
    const clusterTargets = new Float32Array(layout.positions);
    const adapter = new D3SimulationAdapter();
    adapter.initialize(layout, 3, { alpha: 0.004, alphaTarget: 0 });
    adapter.applyForcePlan({
      specs: buildSimulationPlan({ generation: 1, specs: specsOf("placed") }).workerLayers,
      runtime: {
        dimensionality: 3,
        nodeScales: new Float32Array(layout.nodeCount).fill(1),
        clusterTargets,
        semanticInfluences: {},
        projectionFrame: null,
      },
      registry: createWorkerForceRegistry(),
      runtimeSignature: "placed",
      topologyGeneration: 1,
      reheat: { ...reheat("force"), currentMode: "placed" },
    });
    const node = pickNode(layout, "leaf");
    const hops = hopsFrom(layout, node);
    const atStart = positionsOf(adapter, layout);
    const home = atStart(node);

    adapter.setLocalHeatSources([node]);
    const fixed = new Float32Array(layout.nodeCount * NODE_STRIDE).fill(Number.NaN);
    for (let i = 0; i < layout.nodeCount; i += 1) fixed[i * NODE_STRIDE + 3] = 0;
    const offset = node * NODE_STRIDE;
    for (let t = 1; t <= DRAG_TICKS; t += 1) {
      fixed.set([home[0] + (DRAG.x * t) / DRAG_TICKS, home[1] + (DRAG.y * t) / DRAG_TICKS, home[2], 1], offset);
      adapter.applyConstraints(fixed);
      adapter.tick(1);
    }
    fixed.set([Number.NaN, Number.NaN, Number.NaN, 0], offset);
    adapter.applyConstraints(fixed);
    adapter.setLocalHeatSources([]);
    adapter.tick(AFTER_TICKS);

    const atEnd = positionsOf(adapter, layout);
    adapter.dispose();
    expect(distance(atEnd(node), home)).toBeLessThan(DRAG_LENGTH * 0.1);
    const far = [...hops.keys()].filter((index) => hops[index] === -1 || hops[index]! > 3);
    const farDrift = far.reduce((sum, index) => sum + distance(atEnd(index), atStart(index)), 0) / far.length;
    expect(farDrift).toBeLessThan(0.5);
  });
});
