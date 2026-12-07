import type { Vector3Like } from "three";

import { useGraphStore } from "@/entities/brain/store/graphStore";
import { datasetHasPlaces } from "@/features/scene/graph/simulation/lib/datasetPlaces";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";

/**
 * Main-thread side of the drag physics (#67, #109): the worker keeps a local
 * heat around the dragged node(s), leaving the rest of the Scene at its own
 * alpha, and takes the release velocity as inertia (see
 * `d3Adapter/localHeat.ts`). Node ids are mapped to the current layout's
 * indices; before a simulation exists there is nothing to heat.
 */

const layoutIndices = (nodeIds: Iterable<string>) => {
  const layout = useSimulationStore.getState().simulationLayout;
  if (!layout) return null;
  const indices: number[] = [];
  for (const id of nodeIds) {
    const index = layout.nodeIndexById.get(id);
    if (index !== undefined) indices.push(index);
  }
  return { generation: layout.generation, indices };
};

/** Heats the neighbourhood of the dragged nodes for the duration of a drag. */
export const heatDraggedNodes = (nodeIds: Iterable<string>): void => {
  const resolved = layoutIndices(nodeIds);
  if (!resolved) return;
  globalWorkerHandleRef.current?.post({
    type: "localHeat",
    generation: resolved.generation,
    sourceIndices: resolved.indices,
  });
};

/**
 * Ends a drag: the local heat starts cooling, and each node in `velocities`
 * (world units per simulation tick) glides on with that velocity.
 */
export const releaseDraggedNodes = (velocities: ReadonlyMap<string, Vector3Like>): void => {
  const layout = useSimulationStore.getState().simulationLayout;
  const handle = globalWorkerHandleRef.current;
  if (!layout || !handle) return;
  handle.post({ type: "localHeat", generation: layout.generation, sourceIndices: [] });

  const indices: number[] = [];
  const flat: number[] = [];
  velocities.forEach((velocity, id) => {
    const index = layout.nodeIndexById.get(id);
    if (index === undefined) return;
    indices.push(index);
    flat.push(velocity.x, velocity.y, velocity.z);
  });
  if (indices.length === 0) return;
  handle.post({ type: "impulse", generation: layout.generation, indices, velocities: flat });
};

/**
 * Whether a node a drag lets go of is held where it comes to rest (#109): in
 * every layout but Real places, whose promise is the opposite ("a dragged node
 * springs back" to the place its file gives it). Real places with nothing to
 * place lays out like Force (#185), and holds like it; when a place arrives and
 * Real places takes over, the nodes held meanwhile are let go
 * (`collectForceFrameInputs`).
 */
export const holdsReleasedNodes = (): boolean =>
  useSimulationStore.getState().layoutMode !== "placed" || !datasetHasPlaces(useGraphStore.getState().brain);
