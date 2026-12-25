/** A node sized by a count carries its share (0 to 1) of the Dataset's largest under this key. */
export const NODE_SIZE_SHARE_PROPERTY = "nodeSizeShare";

/** What sizing reads of a parsed file: its nodes' properties and which node hangs under which. */
interface SizedPayload {
  nodes: readonly { id?: string | null; properties?: Record<string, unknown> | null }[];
  links: readonly { source?: string | null; target?: string | null; type?: string | null }[];
}

/**
 * Each sized node's share of the largest total, by its id in the file (#276). A total is the node's
 * own `property` plus the totals of the nodes under it along `over` links (child to parent). A node
 * without the property as a number gets no share.
 */
export const nodeSizeShares = (
  { nodes, links }: SizedPayload,
  { property, over }: { property: string; over: string },
): Map<string, number> => {
  const own = new Map<string, number>();
  for (const node of nodes) {
    const value = node.properties?.[property];
    if (node.id != null && typeof value === "number" && Number.isFinite(value)) own.set(node.id, Math.max(0, value));
  }
  const children = new Map<string, string[]>();
  for (const link of links) {
    if (link.type !== over || link.source == null || link.target == null || !own.has(link.source)) continue;
    const under = children.get(link.target);
    if (under) under.push(link.source);
    else children.set(link.target, [link.source]);
  }
  const totals = new Map<string, number>();
  const totalOf = (id: string): number => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    // Set before the children are read: a file whose areas loop ends here.
    totals.set(id, own.get(id)!);
    const total = (children.get(id) ?? []).reduce((sum, child) => sum + totalOf(child), own.get(id)!);
    totals.set(id, total);
    return total;
  };
  let largest = 0;
  for (const id of own.keys()) largest = Math.max(largest, totalOf(id));
  return new Map([...own.keys()].map((id) => [id, largest > 0 ? totals.get(id)! / largest : 0]));
};
