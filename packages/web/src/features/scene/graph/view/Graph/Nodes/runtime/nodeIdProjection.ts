import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import type { NodeObject } from "@/shared/types/graphData";

export function collectProjectionNodeIds(
  nodes: readonly NodeObject<BrainNodeAttributes>[]
): string[] {
  return nodes
    .map((node) => (node.id != null ? String(node.id) : null))
    .filter((nodeId): nodeId is string => nodeId !== null);
}
