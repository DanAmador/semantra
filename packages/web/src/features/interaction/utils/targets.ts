import type { SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import type { InteractionTarget } from "@/features/interaction/intents";
import type { PointerArgs } from "@/features/interaction/utils/typedEvents";

export const createNodeTarget = (node: SimulationNode): InteractionTarget => {
  const nodeId = node.id != null ? String(node.id) : null;
  const x = node.x;
  const y = node.y;
  const z = node.z;
  const worldPosition =
    x != null && y != null && z != null ? { x, y, z } : undefined;

  const baseTarget = {
    type: "node" as const,
    id: nodeId,
    worldPosition,
  };

  return {
    ...baseTarget,
    payload: {
      target: { ...baseTarget },
      node,
    },
  };
};

export const createNodeTargetFromArgs = () => {
  return (args: PointerArgs): InteractionTarget | null => {
    if (!args || args.length === 0) return null;
    const [node] = args;
    if (!node || typeof node !== "object") return null;
    if (!("id" in node)) return null;

    const typedNode = node as SimulationNode;
    const nodeId = typedNode.id != null ? String(typedNode.id) : null;
    if (!nodeId) return null;

    return createNodeTarget(typedNode);
  };
};
