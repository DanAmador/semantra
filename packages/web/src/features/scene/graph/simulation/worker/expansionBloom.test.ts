import { describe, expect, it, vi } from "vitest";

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
import {
  PLANE_CONSTRAINT_SETTLE_MS,
  planeNormalFromQuaternion,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import type { SimulationLink, SimulationNode } from "@/features/scene/graph/simulation/state";
import { initializeSimulationNodePositions } from "@/features/scene/graph/simulation/state/lifecycleActions";
import type { ProjectionFrame } from "@/shared/types/simulation";

const PARENT_ID = "demo-wikidata:Q7259";
const PARENT_AT = { x: -37, y: 90, z: 90 };
const CHILDREN = 70;
const NODE_STRIDE = 4;

const quietReheat: WorkerReheat = {
  currentMode: "force",
  pipelineChanged: false,
  pipelineShapeUnchanged: true,
  structureChanged: false,
  interactionActive: false,
  simulationWarmRequestCount: 0,
};

/**
 * Expanding a node with many neighbours (the live case this reproduces: Ada
 * Lovelace, "Expand neighbours", 70 children) through the production seed and
 * the default preset's real worker force plan.
 */
/** Plane YZ (normal +x): a side-on 2D frame, the case a ring laid in XY or a
 *  flattened 3D sphere handles worst. */
const SIDE_ON_FRAME: ProjectionFrame = {
  quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
  origin: { x: 0, y: 0, z: 0 },
};

const expandAndSettle = ({
  dimensionality = 3,
  bystanders = 0,
}: {
  /** 2 runs the scene flattened onto `SIDE_ON_FRAME`. */
  dimensionality?: 2 | 3;
  /** Settled, unrelated nodes elsewhere in the scene, to push its size past
   *  the charge's `maxNodes` gate. */
  bystanders?: number;
} = {}) => {
  const preset = BUILT_IN_PRESETS.find((candidate) => candidate.id === DEFAULT_SIMULATION_PRESET_ID)!;
  const specs = resolvePresetForceSpecs(preset, null, 3);
  const projectionFrame = dimensionality === 2 ? SIDE_ON_FRAME : null;

  const parent = { id: PARENT_ID, label: "Parent" } as SimulationNode;
  const children = Array.from(
    { length: CHILDREN },
    (_, i) => ({ id: `demo-wikidata:Q${1000 + i * 7919}`, label: `Child ${i}` }) as SimulationNode
  );
  // Bystanders sit on a loose grid far from the expansion (well outside the
  // charge's reach), already positioned like any settled node.
  const previousKinematicsByNodeId = new Map<string, { x: number; y: number; z: number }>([
    [PARENT_ID, PARENT_AT],
  ]);
  const others = Array.from({ length: bystanders }, (_, i) => {
    const id = `bystander-${i}`;
    previousKinematicsByNodeId.set(id, {
      x: 0,
      y: 5_000 + (i % 50) * 60,
      z: 5_000 + Math.floor(i / 50) * 60,
    });
    return { id, label: id } as SimulationNode;
  });
  const nodes = [parent, ...children, ...others];
  const links = children.map(
    (child) =>
      ({ id: `e-${String(child.id)}`, source: PARENT_ID, target: child.id }) as unknown as SimulationLink
  );

  initializeSimulationNodePositions({
    nodes,
    links,
    previousKinematicsByNodeId,
    layoutMode: "force",
    forceSpecs: specs,
    dimensionality,
    projectionFrame,
  });
  const layout = createSimulationBufferLayout({ nodes, links, generation: 1, dimensionality });

  // The plane constraint glides in over PLANE_CONSTRAINT_SETTLE_MS of wall
  // time; pin the clock past that so the test runs fully flattened.
  const nowSpy = projectionFrame ? vi.spyOn(performance, "now").mockReturnValue(1_000) : null;

  const adapter = new D3SimulationAdapter();
  adapter.initialize(layout, dimensionality, { alpha: 1, alphaTarget: 0 });
  const normal = projectionFrame ? planeNormalFromQuaternion(projectionFrame.quaternion) : null;
  adapter.applyForcePlan({
    specs: buildSimulationPlan({ generation: 1, specs }).workerLayers,
    runtime: {
      dimensionality,
      nodeScales: new Float32Array(nodes.length).fill(1),
      clusterTargets: new Float32Array(nodes.length * NODE_STRIDE),
      semanticInfluences: {},
      projectionFrame: normal
        ? { normal: [normal.x, normal.y, normal.z], origin: [0, 0, 0], epoch: 1 }
        : null,
    },
    registry: createWorkerForceRegistry(),
    runtimeSignature: "bloom",
    topologyGeneration: 1,
    reheat: quietReheat,
  });
  nowSpy?.mockReturnValue(1_000 + PLANE_CONSTRAINT_SETTLE_MS + 1);
  adapter.tick(300);
  nowSpy?.mockRestore();

  const positions = new Float32Array(nodes.length * NODE_STRIDE);
  adapter.writePositions(positions);
  adapter.dispose();

  const at = (index: number) => [
    positions[index * NODE_STRIDE],
    positions[index * NODE_STRIDE + 1],
    positions[index * NODE_STRIDE + 2],
  ];
  const parentPos = at(0);
  const childPos = children.map((_, i) => at(i + 1));
  const closestChildToParent = Math.min(
    ...childPos.map((c) => Math.hypot(c[0] - parentPos[0], c[1] - parentPos[1], c[2] - parentPos[2]))
  );

  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const [x, y, z] of childPos) {
    const dx = x - parentPos[0];
    const dy = y - parentPos[1];
    const dz = z - parentPos[2];
    const distance = Math.hypot(dx, dy, dz);
    sx += dx / distance;
    sy += dy / distance;
    sz += dz / distance;
  }
  const nearestSibling = childPos
    .map((a, i) =>
      Math.min(
        ...childPos
          .filter((_, j) => j !== i)
          .map((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))
      )
    )
    .sort((a, b) => a - b);

  return {
    /** 0 = children all around the parent, 1 = all on one side (a cone). */
    oneSidedness: Math.hypot(sx, sy, sz) / CHILDREN,
    medianNearestSibling: nearestSibling[Math.floor(nearestSibling.length / 2)],
    closestChildToParent,
  };
};

describe("an expansion blooms around its parent (default preset)", () => {
  it("spreads the children all around the parent instead of a one-sided cone", () => {
    // Before #66 this settled at about 0.83: every child on one side.
    expect(expandAndSettle().oneSidedness).toBeLessThan(0.25);
  });

  it("keeps siblings apart instead of piled together", () => {
    // Before #66 the median gap between siblings was about 29 world units.
    expect(expandAndSettle().medianNearestSibling).toBeGreaterThan(60);
  });
});

describe("an expansion blooms in a flattened 2D scene too", () => {
  it("spreads all around the parent in the plane, with no child left on top of it", () => {
    const result = expandAndSettle({ dimensionality: 2 });
    expect(result.oneSidedness).toBeLessThan(0.25);
    // 70 children on one ring are packed about 29 apart (collide spacing).
    expect(result.medianNearestSibling).toBeGreaterThan(20);
    // Seeded on a flattened 3D sphere, the pole children ended up about 36
    // units from the parent (piled on it); on the in-plane ring, about 194.
    expect(result.closestChildToParent).toBeGreaterThan(150);
  });
});

describe("an expansion in a scene above the charge's 2,000-node gate (seeding alone)", () => {
  it("still spreads around the parent without the many-body charge", () => {
    // 1 + 70 + 1,999 = 2,070 nodes: the charge switches itself off, so only
    // the balanced seeding and the links shape the expansion.
    const result = expandAndSettle({ bystanders: 1_999 });
    expect(result.oneSidedness).toBeLessThan(0.25);
    expect(result.medianNearestSibling).toBeGreaterThan(60);
  }, 30_000);
});
