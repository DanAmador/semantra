import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * A fold link's interaction flags (ticket semantra/supernodes/040), read from the brain: it is not
 * a brain edge and carries none of its own, so its look comes from its two hubs' flags and its
 * source links' flags. That adds no state channel: hover a hub and its fold links read hovered, a
 * path painted on one of its source links reads path, a dimmed hub dims it, a hidden hub hides it.
 */
export interface FoldLinkFlags {
  isHidden: boolean;
  isActive: boolean;
  isHovered: boolean;
  isPreviewed: boolean;
  isHighlighted: boolean;
  isDimmed: boolean;
  isPath: boolean;
}

export const foldLinkFlags = (
  link: { id?: string; source: string; target: string; edgeKeys?: readonly string[] },
  graph: Pick<GraphologyBrain["graph"], "hasNode" | "hasEdge" | "getNodeAttributes" | "getEdgeAttribute">,
  hoveredEdgeKeys?: ReadonlySet<string>
): FoldLinkFlags => {
  const a = graph.hasNode(link.source) ? (graph.getNodeAttributes(link.source) as unknown as Record<string, unknown>) : undefined;
  const b = graph.hasNode(link.target) ? (graph.getNodeAttributes(link.target) as unknown as Record<string, unknown>) : undefined;
  if (!a || !b) {
    return { isHidden: true, isActive: false, isHovered: false, isPreviewed: false, isHighlighted: false, isDimmed: false, isPath: false };
  }
  const either = (attr: string) => a[attr] === true || b[attr] === true;
  return {
    isHidden: a.active === false || b.active === false,
    isActive: a.isActive === true && b.isActive === true,
    // Hovered when a hub is, or when the pointer is on the link itself (its id is in the hover store).
    isHovered: either("isHovered") || (link.id !== undefined && hoveredEdgeKeys?.has(link.id) === true),
    isPreviewed: either("isPreviewed"),
    isHighlighted: a.isHighlighted === true && b.isHighlighted === true,
    isDimmed: either("isDimmed"),
    isPath: (link.edgeKeys ?? []).some((key) => graph.hasEdge(key) && graph.getEdgeAttribute(key, "isPath") === true),
  };
};
