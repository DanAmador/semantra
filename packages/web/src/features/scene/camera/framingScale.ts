import type { Sphere } from "three";

import type { FramingScale } from "@/features/scene/camera/framingRadius";
import { robustBoundingSphere } from "@/features/scene/camera/robustBoundingSphere";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import {
  useSimulationStore,
  type SimulationNode,
  type SimulationStoreState,
} from "@/features/scene/graph/simulation/state";
import { getNodePickRadius } from "@/features/scene/graph/view/Graph/Nodes/instancedNodeRaycast";

type PositionedNode = Pick<SimulationNode, "x" | "y" | "z">;

/**
 * Where every simulated node is RIGHT NOW. `useSimulationWorker` copies each
 * worker tick into `simulationLayout.positions`, so that buffer is live. The
 * node objects in `nodeLookup` are not: `simulationCreate` seeds them once
 * and nothing writes worker positions back, so they stay where the node
 * spawned. Framing from them put a lone node off-center once physics moved
 * it. Falls back to `nodeLookup` only while no layout exists yet.
 */
export const liveSimulationPositions = (
  state: Pick<SimulationStoreState, "nodeLookup" | "simulationLayout"> = useSimulationStore.getState()
): PositionedNode[] => {
  const layout = state.simulationLayout;
  if (!layout || layout.nodeCount === 0) return [...state.nodeLookup.values()];
  const points: PositionedNode[] = [];
  for (let index = 0; index < layout.nodeCount; index += 1) {
    const offset = index * NODE_STRIDE;
    const x = layout.positions[offset];
    const y = layout.positions[offset + 1];
    const z = layout.positions[offset + 2];
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) points.push({ x, y, z });
  }
  return points;
};

/**
 * Bounding sphere of every node in `nodes` (the measure `fitCameraToGraph`
 * frames), or null when none has a position.
 *
 * H2 ("fit frames the body of the graph, not its outliers"): goes through
 * `robustBoundingSphere`, so below 20 nodes this is still the full sphere
 * (every node included, however far — a small graph must still show all of
 * it), and at or above 20 nodes it is the centroid plus the 95th-percentile
 * distance from it, so a handful of nodes physics has flung far away don't
 * shrink Fit down to a dot.
 */
export const boundingSphereOfSimulationNodes = (
  nodes: Iterable<PositionedNode>
): Sphere | null => {
  const points = Array.from(nodes, (node) => ({ x: node.x ?? 0, y: node.y ?? 0, z: node.z ?? 0 }));
  return robustBoundingSphere(points);
};

/**
 * Reads the `FramingScale` for framing `ids` from the main-thread simulation
 * kinematics (`useSimulationStore.nodeLookup`, the same source the result
 * framing readiness probe and `fitCameraToGraph` read). The node size uses
 * `getNodePickRadius`, the rendered sphere radius plus a small hit margin, so
 * the render size isn't restated here.
 */
export const readFramingScale = (ids: Iterable<string>): FramingScale => {
  const { nodeLookup } = useSimulationStore.getState();
  let nodeVisualRadius = 0;
  for (const id of ids) {
    const node = nodeLookup.get(id);
    if (node) nodeVisualRadius = Math.max(nodeVisualRadius, getNodePickRadius(node));
  }
  const sceneRadius = boundingSphereOfSimulationNodes(liveSimulationPositions())?.radius ?? 0;
  return { nodeVisualRadius, sceneRadius };
};
