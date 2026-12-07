import type { GraphInputPayload, LinkInput, NodeInput } from "@semantra/core";

export interface DiscoveredOntologyKinds {
  nodeKinds: string[];
  linkKinds: string[];
}

export const extractOntologyKindsFromPayload = (
  payload: GraphInputPayload<NodeInput, LinkInput>
): DiscoveredOntologyKinds => {
  const nodeKinds = new Set<string>();
  const linkKinds = new Set<string>();

  payload.nodes.forEach((node) => {
    if (node.type) {
      nodeKinds.add(node.type);
    }
  });

  payload.links.forEach((link) => {
    if (link.type) {
      linkKinds.add(link.type);
    }
  });

  return {
    nodeKinds: Array.from(nodeKinds),
    linkKinds: Array.from(linkKinds),
  };
};

export const mergeOntologyKinds = (
  existing: string[],
  discovered: string[]
): string[] => Array.from(new Set([...existing, ...discovered]));
