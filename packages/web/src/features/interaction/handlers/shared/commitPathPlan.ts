import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { createPathFromParts } from "@/features/interaction/lib/pathFromSelection";
import type { PathPlan } from "@/features/interaction/lib/pathResolution";

/**
 * Maps a resolved {@link PathPlan} to a local path Query; the shared tail of "find path"
 * used by both the context menu and `PathGestureHandler` (#239). All gestures and menus build
 * a local path on the graph; `resolveConnectorPathTarget` only decides whether a fetch offer is made.
 */
export const commitPathPlan = (brain: GraphologyBrain, plan: PathPlan | null): void => {
  if (!plan) return;
  const startId = plan.type === "connector" ? plan.sourceEntityId : plan.anchorNodeId;
  const endId = plan.type === "connector" ? plan.targetEntityId : plan.targetNodeId;
  createPathFromParts(brain, [
    { kind: "node", nodeIds: [startId] },
    { kind: "node", nodeIds: [endId] },
  ]);
};
