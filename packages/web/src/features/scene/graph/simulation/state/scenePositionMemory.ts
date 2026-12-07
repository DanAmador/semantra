import type { Vector3Like } from "three";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  NODE_STRIDE,
  type SimulationBufferLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { createPositionMemory } from "@/features/scene/graph/simulation/lib/positionMemory";

/**
 * The page session's position memory (#75, `positionMemory.ts`). `simulationCreate` fills it
 * with the last spot of every node that leaves the Scene (a Query toggled off, a Timeline Block
 * that drops it, a dataset detached) and reads it when a Query brings a node back.
 *
 * Forgotten when the Scene is cleared (loading a workspace or a shared link, "Start fresh",
 * closing the scene: everything that goes through `resetScene`) and when the layout mode changes
 * (`simulationStore.ts`), since a new mode rearranges the whole Scene. Never persisted.
 */
const memory = createPositionMemory();

/** Generation of the layout that was live when the Scene was cleared. Its nodes left because
 *  the whole Scene was reset, not because a Query dropped them, so they are not remembered. */
let clearedLayoutGeneration: number | null = null;
const brainsWatchedForClear = new WeakSet<GraphologyBrain>();

/** Remembers where each node of `layout` that is not in `nextNodeIds` was when it left. */
export const rememberDepartedNodes = (
  layout: SimulationBufferLayout | null,
  nextNodeIds: ReadonlySet<string>,
): void => {
  if (!layout || layout.generation === clearedLayoutGeneration) return;
  layout.nodeIds.forEach((nodeId, index) => {
    if (nextNodeIds.has(nodeId)) return;
    const offset = index * NODE_STRIDE;
    memory.remember(nodeId, {
      x: layout.positions[offset]!,
      y: layout.positions[offset + 1]!,
      z: layout.positions[offset + 2]!,
    });
  });
};

export const recallRememberedPosition = (nodeId: string): Vector3Like | undefined => memory.recall(nodeId);

/** Nodes back in the Scene are the live layout's again: drop their old spots, so the memory's
 *  cap only counts nodes that are still away. */
export const forgetReturnedNodes = (nodeIds: Iterable<string>): void => {
  for (const nodeId of nodeIds) memory.forget(nodeId);
};

export const forgetAllRememberedPositions = (): void => {
  memory.clear();
};

/**
 * Forgets everything when `brain` fires `cleared`, and skips the departures of the layout live
 * at that moment (read through `liveLayoutGeneration`): the rebuild that empties the simulation
 * runs after the clear. Idempotent per brain.
 */
export const forgetPositionsWhenSceneClears = (
  brain: GraphologyBrain,
  liveLayoutGeneration: () => number | null,
): void => {
  if (brainsWatchedForClear.has(brain)) return;
  brainsWatchedForClear.add(brain);
  brain.on("cleared", () => {
    memory.clear();
    clearedLayoutGeneration = liveLayoutGeneration();
  });
};

/** Test-only: an empty memory with no cleared layout pending. */
export const __resetScenePositionMemoryForTest = (): void => {
  memory.clear();
  clearedLayoutGeneration = null;
};
