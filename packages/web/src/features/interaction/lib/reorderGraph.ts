import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { upsertLocalizedTugs } from "@/features/scene/derivation/attractTugLowering";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { planBranchSectors } from "@/features/scene/graph/simulation/lib/branchSectorLayout";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSimulationConfigStore } from "@/shared/store";

const REORDER_DURATION_MS = 420;

type Position = Readonly<{ x: number; y: number; z: number }>;

const selectedVisibleNodeIds = (brain: GraphologyBrain, selected: Iterable<string>) => {
  const selectedIds = new Set(selected);
  const ids: string[] = [];
  brain.graph.forEachNode((id, attrs) => {
    const nodeId = String(id);
    if (!selectedIds.has(nodeId) || attrs.active === false || attrs.isPinned === true) return;
    ids.push(nodeId);
  });
  return ids.sort();
};

/**
 * Give only the selected nodes temporary, deterministic destinations around
 * their present centre. It intentionally does not walk edges: unselected
 * neighbours receive no reorder tug and retain their existing layout.
 */
export const planGraphReorder = (brain: GraphologyBrain, selected: Iterable<string>): void => {
  const nodeIds = selectedVisibleNodeIds(brain, selected);
  if (nodeIds.length < 2) return;

  const layout = useSimulationStore.getState().simulationLayout;
  if (!layout) return;

  const positions = new Map<string, Position>();
  for (const nodeId of nodeIds) {
    const index = layout.nodeIndexById.get(nodeId);
    if (index === undefined) continue;
    const offset = index * NODE_STRIDE;
    const x = layout.positions[offset];
    const y = layout.positions[offset + 1];
    const z = layout.positions[offset + 2];
    if (![x, y, z].every(Number.isFinite)) continue;
    positions.set(nodeId, { x, y, z });
  }

  const movableNodeIds = nodeIds.filter((nodeId) => positions.has(nodeId));
  if (movableNodeIds.length < 2) return;

  const centroid = movableNodeIds.reduce<Position>(
    (total, nodeId) => {
      const position = positions.get(nodeId)!;
      return { x: total.x + position.x, y: total.y + position.y, z: total.z + position.z };
    },
    { x: 0, y: 0, z: 0 },
  );
  const centre = {
    x: centroid.x / movableNodeIds.length,
    y: centroid.y / movableNodeIds.length,
    z: centroid.z / movableNodeIds.length,
  };
  const sectors = planBranchSectors({
    parentId: "selection-centroid",
    children: movableNodeIds.map((id) => ({ id, degree: 1 })),
    dimensionality: useSimulationConfigStore.getState().dimensionality,
  });
  const startedAt = Date.now();

  upsertLocalizedTugs(
    movableNodeIds.map((nodeId) => {
      const sector = sectors.get(nodeId)!;
      return {
        id: `reorder:selected:${nodeId}`,
        targetNodeId: nodeId,
        targetPosition: centre,
        nodeIds: [nodeId],
        direction: "out" as const,
        durationMs: REORDER_DURATION_MS,
        startedAt,
        strength01: 0.55,
        damping01: 0.55,
        radius01: Math.min(1, sector.radius / 420),
        targetDirection: sector.direction,
      };
    }),
  );
};
