import { forceSimulation } from "d3-force-3d";
import { Vector3, type Vector3Like } from "three";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { buildProjectionSimulationLayout } from "@/features/scene/graph/simulation/buffers/projectionBufferAdapter";
import {
  getSimulationLayoutTransferables,
  HELD_CONSTRAINT_FLAG,
  NODE_STRIDE,
  toTransferableSimulationLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { D3_FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import {
  planeNormalFromQuaternion,
  projectPointOntoPlane,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { planBranchSectors } from "@/features/scene/graph/simulation/lib/branchSectorLayout";
import {
  buildClusterLayout,
  getClusterMetaParamsFromSpecs,
  getClusterSeedPosition,
} from "@/features/scene/graph/simulation/lib/clusterLayout";
import { datasetPlacedTargets } from "@/features/scene/graph/simulation/lib/datasetPlaces";
import { hashCentered, hashRange } from "@/features/scene/graph/simulation/lib/deterministicSeed";
import {
  clusterKeysFor,
  currentArrangeLayout,
  treeHierarchyConfigFor,
} from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import {
  currentClusterGrouping,
  groupedClusterTargets,
} from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import {
  buildTreeFrameLayout,
  getTreeLayoutMetaFromSpecs,
} from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import {
  forgetPositionsWhenSceneClears,
  forgetReturnedNodes,
  recallRememberedPosition,
  rememberDepartedNodes,
} from "@/features/scene/graph/simulation/state/scenePositionMemory";
import {
  getSimulationBaselineAlphaTarget,
  resolveWarmPulse,
} from "@/features/scene/graph/simulation/state/simulationWarmState";
import type {
  SimulationGetState,
  SimulationSetState,
} from "@/features/scene/graph/simulation/state/storeTypes";
import {
  globalWorkerHandleRef,
  lastKnownWorkerAlphaRef,
} from "@/features/scene/graph/simulation/worker/workerHandle";
import { useSimulationConfigStore } from "@/shared/store";
import type { ProjectionFrame } from "@/shared/types/simulation";

const createRandomSeedPosition = (nodeId: string): Vector3Like => {
  const angle = hashRange(nodeId, "seed-angle", 0, Math.PI * 2);
  const radius = hashRange(nodeId, "seed-radius", 50, 150);
  const height = hashCentered(nodeId, "seed-height", 200);
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    z: height,
  };
};

const NEIGHBOR_SPAWN_JITTER = 30;

/**
 * New nodes whose only positioned neighbour is one node (the children of an
 * expansion) are seeded on a shell around it, this fraction of the link rest
 * length away, one child per direction of a balanced Fibonacci sphere
 * (`planBranchSectors`, the same directions the semantic expansion fan tugs
 * toward).
 *
 * Seeding them all on the parent (±15 units of jitter) made the first ticks
 * one violent explosion: every link starts squeezed to a twentieth of its rest
 * length, and the parent absorbs the tiny net imbalance of the jitter times
 * that squeeze, so it is launched one way and all the children end up on the
 * other side (a one-sided cone the links then happily hold, since any
 * arrangement at rest length is an equilibrium). On a balanced shell the
 * directions cancel out exactly and the springs start far less squeezed, so
 * the children bloom outward evenly. 0.35 keeps the start visibly close to
 * the parent (about 90 units for the default 260-unit link).
 */
export const BLOOM_SEED_RADIUS_FRACTION = 0.35;
/** Link rest length assumed when no link spec states one (base preset value). */
const DEFAULT_LINK_REST_DISTANCE = 220;

const linkEndpointId = (end: SimulationLink["source"]) =>
  String(typeof end === "object" && end !== null ? (end as SimulationNode).id : end);

/** What the neighbour-based seeds read a positioned node's spot from. */
type PositionLookup = Pick<ReadonlyMap<string, { x?: number; y?: number; z?: number }>, "get">;

const linkRestDistance = (forceSpecs: readonly { type: string; params?: unknown }[]) => {
  const link = forceSpecs.find((spec) => spec.type === D3_FORCE_TYPES.LINK);
  const distance = (link?.params as { distance?: unknown } | undefined)?.distance;
  return typeof distance === "number" && Number.isFinite(distance) && distance > 0
    ? distance
    : DEFAULT_LINK_REST_DISTANCE;
};

/**
 * Bloom seeds for new nodes that hang off exactly one already-positioned node
 * (see `BLOOM_SEED_RADIUS_FRACTION`). Deterministic: the same expansion (same
 * anchor, same children, same links) always seeds identically.
 */
/**
 * Two unit vectors spanning the plane a 2D-mode layout is flattened onto: the
 * projection frame's plane (normal = world +Z rotated by its quaternion, the
 * same normal the plane constraint projects along), or the XY plane when no
 * frame is set. Uses the same basis construction as the expansion fan
 * (`planeBasis` in `expansionFan.ts`).
 */
const bloomPlaneBasis = (projectionFrame: ProjectionFrame | null | undefined) => {
  if (!projectionFrame) {
    return { e1: new Vector3(1, 0, 0), e2: new Vector3(0, 1, 0) };
  }
  const n = planeNormalFromQuaternion(projectionFrame.quaternion);
  const normal = new Vector3(n.x, n.y, n.z);
  const reference = Math.abs(normal.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
  const e1 = new Vector3().crossVectors(reference, normal).normalize();
  const e2 = new Vector3().crossVectors(normal, e1).normalize();
  return { e1, e2 };
};

/**
 * Drops a point straight onto the plane a 2D-mode layout is flattened onto (the frame's plane,
 * or XY with no frame), the same hard projection 2D cluster targets get
 * (`SimulationRuntimeBufferSet.fillRuntime`).
 */
const flattenOntoPlane = (projectionFrame: ProjectionFrame | null | undefined) => {
  const normal = projectionFrame ? planeNormalFromQuaternion(projectionFrame.quaternion) : { x: 0, y: 0, z: 1 };
  const origin = projectionFrame?.origin ?? { x: 0, y: 0, z: 0 };
  return (point: Vector3Like) => projectPointOntoPlane(point, normal, origin);
};

const planBloomSeeds = ({
  newNodeIds,
  links,
  previousKinematicsByNodeId,
  radius,
  dimensionality,
  projectionFrame,
}: {
  newNodeIds: ReadonlySet<string>;
  links: readonly SimulationLink[];
  previousKinematicsByNodeId: PositionLookup;
  radius: number;
  dimensionality: 2 | 3;
  projectionFrame: ProjectionFrame | null | undefined;
}): Map<string, Vector3Like> => {
  const isPositioned = (id: string) => {
    const k = previousKinematicsByNodeId.get(id);
    return k?.x !== undefined && k.y !== undefined && k.z !== undefined;
  };
  const degree = new Map<string, number>();
  const anchorsById = new Map<string, Set<string>>();
  for (const link of links) {
    const source = linkEndpointId(link.source);
    const target = linkEndpointId(link.target);
    for (const [node, other] of [
      [source, target],
      [target, source],
    ] as const) {
      if (!newNodeIds.has(node)) continue;
      degree.set(node, (degree.get(node) ?? 0) + 1);
      if (!isPositioned(other)) continue;
      const anchors = anchorsById.get(node) ?? new Set<string>();
      anchors.add(other);
      anchorsById.set(node, anchors);
    }
  }

  const childrenByAnchor = new Map<string, string[]>();
  for (const [nodeId, anchors] of anchorsById) {
    if (anchors.size !== 1) continue;
    const [anchor] = anchors;
    const siblings = childrenByAnchor.get(anchor) ?? [];
    siblings.push(nodeId);
    childrenByAnchor.set(anchor, siblings);
  }

  // In 2D mode the children go on a ring in the flattening plane, not on a
  // sphere: the plane constraint projects orthogonally, so a sphere's pole
  // children (small in-plane offset) would land almost on the parent (15
  // units away for 70 children, 9 for 200, inside the collide radius).
  // planBranchSectors' own 2D mode is an evenly spaced ring in XY, mapped
  // here onto the frame's plane.
  const basis = dimensionality === 2 ? bloomPlaneBasis(projectionFrame) : null;
  const seeds = new Map<string, Vector3Like>();
  for (const [anchor, childIds] of childrenByAnchor) {
    const origin = previousKinematicsByNodeId.get(anchor)!;
    const sectors = planBranchSectors({
      parentId: anchor,
      children: childIds.map((id) => ({ id, degree: degree.get(id) ?? 0 })),
      dimensionality,
    });
    for (const childId of childIds) {
      const planned = sectors.get(childId)!.direction;
      const direction = basis
        ? {
            x: basis.e1.x * planned.x + basis.e2.x * planned.y,
            y: basis.e1.y * planned.x + basis.e2.y * planned.y,
            z: basis.e1.z * planned.x + basis.e2.z * planned.y,
          }
        : planned;
      seeds.set(childId, {
        x: origin.x! + direction.x * radius,
        y: origin.y! + direction.y * radius,
        z: origin.z! + direction.z * radius,
      });
    }
  }
  return seeds;
};

// Returns the centroid of this node's already-positioned neighbors, so new
// nodes spawn near their connection point rather than teleporting from a
// random location. Falls back to null when no neighbor has a known position.
const getNeighborSpawnPosition = (
  nodeId: string,
  links: readonly SimulationLink[],
  previousKinematicsByNodeId: PositionLookup
): Vector3Like | null => {
  let sumX = 0, sumY = 0, sumZ = 0, count = 0;
  for (const link of links) {
    const src = String(typeof link.source === 'object' ? (link.source as SimulationNode).id : link.source);
    const tgt = String(typeof link.target === 'object' ? (link.target as SimulationNode).id : link.target);
    const neighborId = src === nodeId ? tgt : tgt === nodeId ? src : null;
    if (!neighborId) continue;
    const k = previousKinematicsByNodeId.get(neighborId);
    if (k?.x === undefined || k.y === undefined || k.z === undefined) continue;
    sumX += k.x; sumY += k.y; sumZ += k.z;
    count++;
  }
  if (count === 0) return null;
  const j = NEIGHBOR_SPAWN_JITTER;
  return {
    x: sumX / count + hashCentered(nodeId, "jitter-x", j),
    y: sumY / count + hashCentered(nodeId, "jitter-y", j),
    z: sumZ / count + hashCentered(nodeId, "jitter-z", j),
  };
};

export const initializeSimulationNodePositions = ({
  nodes,
  links = [],
  previousKinematicsByNodeId,
  layoutMode,
  forceSpecs,
  dimensionality = 3,
  projectionFrame = null,
  rememberedPositionOf,
}: {
  nodes: SimulationNode[];
  links?: readonly SimulationLink[];
  previousKinematicsByNodeId: ReadonlyMap<
    string,
    {
      x?: number;
      y?: number;
      z?: number;
      vx?: number;
      vy?: number;
      vz?: number;
    }
  >;
  layoutMode: string;
  forceSpecs: readonly { type: string; params?: unknown }[];
  /** 2 when a projection frame flattens the layout; bloom seeds then go on a
   *  ring in that plane instead of a sphere (see `planBloomSeeds`). */
  dimensionality?: 2 | 3;
  projectionFrame?: ProjectionFrame | null;
  /** Where a node that left the Scene last was (#75, `positionMemory.ts`); consulted only for
   *  nodes the live layout does not know. */
  rememberedPositionOf?: (nodeId: string) => Vector3Like | undefined;
}) => {
  // Seeds follow the same Arrange Grouping, default category (#119) and hierarchy the forces pull
  // by (#124), and the same packed Groups Cluster pulls toward (#116), so new nodes start where
  // they end up.
  const arrange = layoutMode === "tree" || layoutMode === "placed" ? currentArrangeLayout() : null;
  const clusterGrouping = layoutMode === "cluster" ? currentClusterGrouping() : null;
  const groupedSeeds = clusterGrouping
    ? groupedClusterTargets(
        clusterGrouping,
        useGraphStore.getState().brain,
        getTreeLayoutMetaFromSpecs(forceSpecs).minEdge,
      ).targets
    : null;
  const clusterKeys = layoutMode === "cluster" && !groupedSeeds ? clusterKeysFor() : null;
  const clusterLayout = clusterKeys
    ? buildClusterLayout({
        nodes,
        getNodeId: (node) => String(node.id),
        getKind: (node) => clusterKeys.keyOf(String(node.id)),
        meta: getClusterMetaParamsFromSpecs(forceSpecs),
      })
    : null;

  nodes.forEach((node) => {
    const previous = previousKinematicsByNodeId.get(String(node.id));
    if (previous) {
      // Live layout kinematics win over node-attribute coordinates, which carry
      // at best stale copies; node attrs only seed genuinely-new nodes.
      node.x = previous.x ?? node.x;
      node.y = previous.y ?? node.y;
      node.z = previous.z ?? node.z;
      node.vx = previous.vx ?? node.vx;
      node.vy = previous.vy ?? node.vy;
      node.vz = previous.vz ?? node.vz;
    }
  });

  const needsInitialization = (node: SimulationNode) =>
    node.x === undefined || node.y === undefined || node.z === undefined;
  // Tree mode seeds new nodes straight at their tree targets (the same layout the x/y/z
  // forces pull toward), so a graph opened in Tree mode starts as a settled tree. Only
  // built when some node is new: a removal keeps every position.
  const treeTargets =
    layoutMode === "tree" && nodes.some(needsInitialization)
      ? buildTreeFrameLayout({
          nodes,
          links,
          meta: getTreeLayoutMetaFromSpecs(forceSpecs),
          config: treeHierarchyConfigFor(arrange),
        }).layout.targets
      : null;
  // Real places mode seeds new nodes at their own places, the targets its x/y/z forces pull toward.
  const placedSeeds =
    layoutMode === "placed" && nodes.some(needsInitialization)
      ? datasetPlacedTargets(useGraphStore.getState().brain, arrange)
      : null;
  const anchoredPositionOf = (nodeId: string) => treeTargets?.get(nodeId) ?? placedSeeds?.get(nodeId) ?? null;
  // A node a Query brings back starts where it last was (#75), so toggles and Timeline scrubs
  // keep the mental map. After the Tree and Real places targets (memory must not fight their
  // anchors), before every guess below. In 2D it comes back on the flattening plane, so the
  // plane constraint has no stale depth to squash.
  const rememberedSeeds = new Map<string, Vector3Like>();
  if (rememberedPositionOf) {
    const flatten = dimensionality === 2 ? flattenOntoPlane(projectionFrame) : null;
    for (const node of nodes) {
      const nodeId = String(node.id);
      if (!needsInitialization(node) || anchoredPositionOf(nodeId)) continue;
      const remembered = rememberedPositionOf(nodeId);
      if (remembered) rememberedSeeds.set(nodeId, flatten ? flatten(remembered) : remembered);
    }
  }
  // A node that came back is positioned for its brand-new neighbours too: they bloom around it
  // or join the centroid instead of spawning at random.
  const positionedLookup: PositionLookup =
    rememberedSeeds.size === 0
      ? previousKinematicsByNodeId
      : { get: (nodeId) => previousKinematicsByNodeId.get(nodeId) ?? rememberedSeeds.get(nodeId) };
  const bloomSeeds = planBloomSeeds({
    newNodeIds: new Set(
      nodes
        .filter((node) => needsInitialization(node) && !rememberedSeeds.has(String(node.id)))
        .map((node) => String(node.id)),
    ),
    links,
    previousKinematicsByNodeId: positionedLookup,
    radius: BLOOM_SEED_RADIUS_FRACTION * linkRestDistance(forceSpecs),
    dimensionality,
    projectionFrame,
  });

  nodes.forEach((node) => {
    if (!needsInitialization(node)) return;

    // In Tree mode the node's tree target wins, in Real places mode its own place, then where
    // the node last was. Otherwise prefer an expansion's balanced shell, then the neighbour
    // centroid, so new nodes appear close to their connections.
    const knownPos = anchoredPositionOf(String(node.id)) ?? rememberedSeeds.get(String(node.id)) ?? null;
    const neighborPos = knownPos
      ? null
      : (bloomSeeds.get(String(node.id)) ??
        getNeighborSpawnPosition(String(node.id), links, positionedLookup));
    // Cluster placement only counts when the layout actually knows the node; its
    // miss fallback is exact origin {0,0,0}, which would stack unclustered
    // singletons. Unknown nodes take the per-id hashed spawn instead.
    const clusterPos =
      groupedSeeds?.get(String(node.id)) ??
      (clusterLayout !== null && clusterLayout.positionsByNodeId.has(clusterLayout.getNodeId(node))
        ? getClusterSeedPosition(clusterLayout, node)
        : null);
    const seedPosition =
      knownPos ?? neighborPos ?? clusterPos ?? createRandomSeedPosition(String(node.id));

    node.x = node.x ?? seedPosition.x;
    node.y = node.y ?? seedPosition.y;
    node.z = node.z ?? seedPosition.z;

    if (node.vx === undefined || node.vy === undefined || node.vz === undefined) {
      const nodeId = String(node.id);
      node.vx = hashCentered(nodeId, "vel-x", 0.1);
      node.vy = hashCentered(nodeId, "vel-y", 0.1);
      node.vz = hashCentered(nodeId, "vel-z", 0.1);
    }
  });
};

export const createLifecycleActions = (set: SimulationSetState, get: SimulationGetState) => ({
  updateSimulationVersion: () =>
    set((state) => ({ simulationVersion: state.simulationVersion + 1 })),

  simulationCreate: (nodes: SimulationNode[], _links: SimulationLink[]) => {
    const currentState = get();
    const configState = useSimulationConfigStore.getState();
    const simulationInputNodes = nodes.map((node) => ({ ...node })) as SimulationNode[];

    const currentSim = currentState.simulation;
    const isDragActive = configState.isDragActive;
    const previousNodes = currentSim?.nodes() ?? [];
    const previousKinematicsByNodeId = new Map<
      string,
      { x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number }
    >();

    // Prefer the worker-synced layout positions (always current) over the stale
    // main-thread d3 sim nodes, which are only updated at topology creation time.
    const currentLayout = currentState.simulationLayout;
    if (currentLayout) {
      currentLayout.nodeIds.forEach((nodeId, index) => {
        const offset = index * NODE_STRIDE;
        previousKinematicsByNodeId.set(nodeId, {
          x: currentLayout.positions[offset],
          y: currentLayout.positions[offset + 1],
          z: currentLayout.positions[offset + 2],
          vx: currentLayout.velocities[offset],
          vy: currentLayout.velocities[offset + 1],
          vz: currentLayout.velocities[offset + 2],
        });
      });
    } else {
      previousNodes.forEach((node) => {
        previousKinematicsByNodeId.set(String(node.id), {
          x: node.x, y: node.y, z: node.z,
          vx: node.vx, vy: node.vy, vz: node.vz,
        });
      });
    }

    const draggedNodePositions = new Map(configState.draggedNodePositions);

    if (currentSim) currentSim.stop();

    // Position memory (#75): nodes leaving the Scene leave their last spot behind, and nodes a
    // Query brings back start from it (`initializeSimulationNodePositions`).
    forgetPositionsWhenSceneClears(
      useGraphStore.getState().brain,
      () => get().simulationLayout?.generation ?? null,
    );
    const nextNodeIds = new Set(simulationInputNodes.map((node) => String(node.id)));
    rememberDepartedNodes(currentLayout, nextNodeIds);

    initializeSimulationNodePositions({
      nodes: simulationInputNodes,
      links: _links,
      previousKinematicsByNodeId,
      layoutMode: currentState.layoutMode,
      forceSpecs: configState.forceSpecs,
      dimensionality: configState.dimensionality ?? 3,
      projectionFrame: configState.projectionFrame,
      rememberedPositionOf: recallRememberedPosition,
    });
    forgetReturnedNodes([...nextNodeIds].filter((nodeId) => !previousKinematicsByNodeId.has(nodeId)));

    const dimensionality = configState.dimensionality ?? 3;
    // No dimensionality-driven z-zeroing here: the worker's plane-projection
    // constraint is the sole flattener, so a rebuild while in 2D must still seed
    // full 3D kinematics or the constraint has nothing to glide from.
    const sim = forceSimulation<SimulationNode, SimulationLink>(simulationInputNodes, 3)
      .nodes(simulationInputNodes)
      .alphaMin(0.005)
      .on("tick", () => {});
    // Deprecated adapter handle for topology seeding only; Worker buffers run physics.
    sim.stop();

    if (isDragActive && draggedNodePositions.size > 0) {
      simulationInputNodes.forEach((node) => {
        const savedPos = draggedNodePositions.get(String(node.id));
        if (savedPos) {
          node.x = savedPos.x; node.y = savedPos.y; node.z = savedPos.z;
          node.fx = savedPos.x; node.fy = savedPos.y; node.fz = savedPos.z;
        }
      });
    }

    const nodeLookup = new Map<string, SimulationNode>();
    sim.nodes().forEach((node) => nodeLookup.set(String(node.id), node));
    const generation = currentState.simulationVersion + 1;
    // No previousNodes fallback: simulationInputNodes already carry the correct
    // kinematics from initializeSimulationNodePositions (live layout wins), and
    // the main-thread sim's nodes are frozen at the previous rebuild, stale.
    const simulationLayout = buildProjectionSimulationLayout({
      nodes: sim.nodes(),
      links: _links,
      generation,
      dimensionality,
    });
    // Nodes a drag let go of stay held from the new topology's first tick (#109), before the
    // constraints are posted again. A node that leaves the Scene loses its hold: back, it joins
    // the layout from its remembered spot (#75). The hold is let go once the new layout is stored
    // (below), since letting it go posts the constraints at once, against the stored layout.
    const departedHeldIds: string[] = [];
    configState.heldNodeIds.forEach((nodeId) => {
      const index = simulationLayout.nodeIndexById.get(nodeId);
      if (index === undefined) {
        departedHeldIds.push(nodeId);
        return;
      }
      const flag = index * NODE_STRIDE + 3;
      if (simulationLayout.fixed[flag] === 0) simulationLayout.fixed[flag] = HELD_CONSTRAINT_FLAG;
    });

    // Measure how much of the topology actually changed so the reheat can be
    // scaled to the delta instead of a flat global bump.
    const previousIds = new Set(previousKinematicsByNodeId.keys());
    let added = 0;
    for (const id of simulationLayout.nodeIds) {
      if (!previousIds.has(id)) added += 1;
    }
    const removed = Math.max(
      0,
      previousIds.size - (simulationLayout.nodeIds.length - added),
    );

    set({
      simulation: sim,
      nodeLookup,
      simulationVersion: generation,
      simulationLayout,
      structureDelta: { added, removed, total: simulationLayout.nodeCount },
    });
    if (departedHeldIds.length > 0) configState.releaseHeldNodes(departedHeldIds);
    configState.setSimulationInProgress(true);

    const warm = resolveWarmPulse(configState.simulationWarmRequests);
    const transferLayout = toTransferableSimulationLayout(simulationLayout);
    globalWorkerHandleRef.current?.post(
      {
        type: "initTopology",
        generation,
        layout: transferLayout,
        dimensionality,
        initialAlpha: Math.max(lastKnownWorkerAlphaRef.current, warm.alpha),
        initialAlphaTarget: warm.alphaTarget,
      },
      getSimulationLayoutTransferables(transferLayout),
    );

  },

  simulationRestart: () => {
    const sim = get().simulation;
    if (sim) {
      get().pulseSimulation("simulation:restart", {
        alphaTarget: getSimulationBaselineAlphaTarget(),
        alpha: 0.5,
      });
    }
  },

  simulationStop: () => {
    const generation = get().simulationLayout?.generation ?? get().simulationVersion;
    globalWorkerHandleRef.current?.post({ type: "stop", generation });
    const configState = useSimulationConfigStore.getState();
    configState.setSimulationInProgress(false);
    configState.simulationWarmRequests.forEach((_, reason) => {
      configState.coolSimulation(reason);
    });
  },

  simulationPause: () => {
    const generation = get().simulationLayout?.generation ?? get().simulationVersion;
    globalWorkerHandleRef.current?.post({ type: "pause", generation });
  },

  simulationResume: () => {
    const generation = get().simulationLayout?.generation ?? get().simulationVersion;
    globalWorkerHandleRef.current?.post({ type: "resume", generation });
  },
});
