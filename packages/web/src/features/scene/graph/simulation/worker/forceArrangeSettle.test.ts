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
import {
  FORCE_ARRANGE_STRENGTH,
  forceArrangeContribution,
} from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import { packGroupAnchors } from "@/features/scene/graph/simulation/lib/hierarchy/groupAnchors";
import { getTreeLayoutMetaFromSpecs } from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { buildLinkWeights, groupLinkHolding } from "@/features/scene/graph/simulation/lib/linkWeights";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

/**
 * Controller ruling on #124: Force mode with an Arrange Grouping pulls softly toward packed
 * Group anchors, so a fresh import reads as tidy Groups. Run on the real worker adapter with
 * the Force preset's real plan on the shipped Graphify sample, `group by folder`.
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

const folder: GroupingKey = { kind: "folder" };
const MEMBERSHIP = computeGroupingMembership(SAMPLE, [folder]).membership;
const FORCE_SPECS = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "force")!, null, 3);
const SPACING = getTreeLayoutMetaFromSpecs(FORCE_SPECS).minEdge;
const ANCHORS = packGroupAnchors(MEMBERSHIP, SPACING).anchorOfNode;

const reheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

/**
 * Force with a Grouping arranging holds the links inside a Group and leans the links between
 * Groups (#116), as the main thread builds them (`collectForceFrameInputs`).
 */
const groupWeights = (layout: SimulationBufferLayout) =>
  buildLinkWeights(
    layout,
    groupLinkHolding({
      key: "groups",
      groupOf: (id) => MEMBERSHIP.get(id)?.at(-1) ?? null,
      targets: ANCHORS,
      minRest: SPACING,
    }),
  );

const settle = (arranged: boolean, perLink = arranged) => {
  const nodes = SAMPLE.nodes.map(
    (node) => ({ id: node.id, label: node.label, type: node.type, properties: node.properties }) as SimulationNode,
  );
  const links = SAMPLE.links.map(
    (link) => ({ id: link.id, source: link.source, target: link.target, type: link.type }) as unknown as SimulationLink,
  );
  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId: new Map(),
    layoutMode: "force",
    forceSpecs: FORCE_SPECS,
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality: 3 });
  const specs: ForceSpec[] = arranged ? mergeForceSpecs(FORCE_SPECS, [forceArrangeContribution(3)]) : FORCE_SPECS;
  const clusterTargets = new Float32Array(layout.nodeIds.length * NODE_STRIDE);
  if (arranged) {
    layout.nodeIds.forEach((id, index) => {
      const anchor = ANCHORS.get(id);
      if (!anchor) return;
      clusterTargets.set([anchor.x, anchor.y, anchor.z], index * NODE_STRIDE);
    });
  }
  const weights = perLink ? groupWeights(layout) : null;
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
      ...(weights ? { linkStrengths: weights.strengths } : {}),
      ...(weights?.distances ? { linkDistances: weights.distances } : {}),
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: arranged ? "arranged" : "plain",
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

type Positions = ReturnType<typeof settle>;

/** Mean distance from each grouped node to its Group's anchor. */
const meanToAnchor = (positions: Positions) => {
  let total = 0;
  let count = 0;
  for (const [id, anchor] of ANCHORS) {
    const p = positions.get(id);
    if (!p) continue;
    total += Math.hypot(p.x - anchor.x, p.y - anchor.y, p.z - anchor.z);
    count += 1;
  }
  return total / count;
};

/**
 * Share of nodes whose nearest neighbour sits in the same innermost Group (the prototype's
 * measure): independent of where the layout ended up, so it compares the two runs fairly.
 */
const sameGroupNeighbourShare = (positions: Positions) => {
  const entries = [...positions].filter(([id]) => MEMBERSHIP.has(id));
  const leafOf = (id: string) => MEMBERSHIP.get(id)!.at(-1);
  let same = 0;
  for (const [id, p] of entries) {
    let best = Number.POSITIVE_INFINITY;
    let nearest = "";
    for (const [other, q] of entries) {
      if (other === id) continue;
      const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2;
      if (d < best) {
        best = d;
        nearest = other;
      }
    }
    if (leafOf(nearest) === leafOf(id)) same += 1;
  }
  return same / entries.length;
};

describe("Force mode arranged by a Grouping (#124 controller ruling)", () => {
  const plain = settle(false);
  const arranged = settle(true);

  it("pulls members toward their Group's anchor: well below the unarranged layout", () => {
    // Measured: about 400 against 1,560 world units (the link rest length is 260).
    expect(meanToAnchor(arranged)).toBeLessThan(0.35 * meanToAnchor(plain));
  });

  it("reads as tidy Groups: most nodes' nearest neighbour is in their own Group", () => {
    // Measured: 1.00 against 0.27 (the prototype measured 0.96 for folder with Arrange on).
    expect(sameGroupNeighbourShare(arranged)).toBeGreaterThan(0.95);
    expect(sameGroupNeighbourShare(plain)).toBeLessThan(0.5);
  });

  it("keeps each Group's territory its own: links between Groups lean instead of dragging (#116)", () => {
    // Measured: 1.00 with per-link strength, 0.90 with every link pulling alike.
    const alike = settle(true, false);
    expect(sameGroupNeighbourShare(arranged)).toBeGreaterThan(sameGroupNeighbourShare(alike));
    expect(meanToAnchor(arranged)).toBeLessThan(meanToAnchor(alike));
  });

  it("is softer than the Cluster preset's pull", () => {
    const cluster = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "cluster")!, null, 3);
    const clusterStrength = (cluster.find((spec) => spec.id === "x")!.params as { strength: number }).strength;
    expect(FORCE_ARRANGE_STRENGTH).toBeLessThan(clusterStrength);
  });
});
