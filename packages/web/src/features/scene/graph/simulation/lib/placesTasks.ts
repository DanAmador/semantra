import { placedTargets } from "./placedLayout";

/**
 * Real places as plain data, for the places Worker (`places.worker.ts`): every node with its place
 * (or none), every link, and each node's inner Group when a Grouping arranges. Pure: the Worker
 * imports it, so nothing here may touch a store, the DOM or React.
 */
export interface PlacesInput {
  nodes: { id: string; properties: { position?: unknown } | null }[];
  links: { source: string; target: string }[];
  /** A node's inner Group, when a Grouping arranges; absent nodes are in none. */
  groups: Record<string, string> | null;
}

/** `[id, x, y, z]` per placed node. */
export type PlacesOutput = [string, number, number, number][];

export const placesTasks = {
  placedTargets: (input: PlacesInput): PlacesOutput => {
    const groups = input.groups;
    const targets = placedTargets(input.nodes, {
      links: input.links,
      ...(groups ? { groupOf: (nodeId: string) => groups[nodeId] ?? null } : {}),
    });
    return Array.from(targets, ([id, { x, y, z }]) => [id, x, y, z]);
  },
};
