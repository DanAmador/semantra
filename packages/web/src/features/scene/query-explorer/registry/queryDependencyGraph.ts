import { laneWord } from "./queryRowGlyph";
import type { QueryListItem } from "./useQueryRegistry";

/** A logical query is the single registry row for all same-id query facets. */
export interface LogicalQueryNode {
  id: string;
  primary: QueryListItem;
  facets: readonly QueryListItem[];
  derived: readonly QueryListItem[];
  /** The Query folder this row sits in: row metadata only, it never determines layout. */
  queryFolderId?: string;
}

export type QueryDependencyEdgeKind = "reference" | "compound" | "action";

export interface QueryDependencyEdge {
  fromId: string;
  toId: string;
  kind: QueryDependencyEdgeKind;
}

export interface QueryDependencyGraph {
  nodes: readonly LogicalQueryNode[];
  edges: readonly QueryDependencyEdge[];
}

const primaryFacet = (facets: readonly QueryListItem[]): QueryListItem =>
  facets.find((facet) => facet.type === "appearance") ??
  facets.find((facet) => facet.type === "structural") ??
  facets[0]!;

/** Builds the registry's query-program view from `parentIds` (references, Query folder membership) and same-id appearance facets (action-binding); deliberately flat, consumers decide filtering. */
export const buildQueryDependencyGraph = (
  items: readonly QueryListItem[],
): QueryDependencyGraph => {
  const facetsById = new Map<string, QueryListItem[]>();
  const order: string[] = [];

  for (const item of items) {
    const facets = facetsById.get(item.id);
    if (facets) {
      facets.push(item);
    } else {
      facetsById.set(item.id, [item]);
      order.push(item.id);
    }
  }

  const nodes = order.map((id) => {
    const facets = facetsById.get(id)!;
    const primary = primaryFacet(facets);
    const queryFolderId = facets
      .flatMap((facet) => facet.parentIds)
      .find((parentId) => {
        const parent = facetsById.get(parentId);
        return parent?.some((facet) => facet.badge === "compound");
      });
    return { id, primary, facets, derived: facets.filter((facet) => facet !== primary), queryFolderId };
  });

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges: QueryDependencyEdge[] = [];
  const seen = new Set<string>();
  const addEdge = (fromId: string, toId: string, kind: QueryDependencyEdgeKind) => {
    const key = `${fromId}\u0000${toId}\u0000${kind}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.push({ fromId, toId, kind });
    }
  };

  for (const node of nodes) {
    for (const parentId of node.facets.flatMap((facet) => facet.parentIds)) {
      if (parentId === node.id || !nodeById.has(parentId)) continue;
      const parent = nodeById.get(parentId)!;
      addEdge(
        parentId,
        node.id,
        parent.facets.some((facet) => facet.badge === "compound")
          ? "compound"
          : "reference",
      );
    }
    if (node.facets.some((facet) => facet.type === "appearance") &&
        node.facets.some((facet) => facet.type !== "appearance")) {
      addEdge(node.id, node.id, "action");
    }
  }

  return { nodes, edges };
};

export const filterQueryDependencyNodes = (
  graph: QueryDependencyGraph,
  { text, showSystem, lanes }: { text: string; showSystem: boolean; lanes: ReadonlySet<string> },
): readonly LogicalQueryNode[] => {
  const needle = text.trim().toLowerCase();
  return graph.nodes.filter((node) => {
    const matchesText = node.facets.some((facet) =>
      !needle ||
      facet.label.toLowerCase().includes(needle) ||
      facet.summary.toLowerCase().includes(needle) ||
      facet.badge.toLowerCase().includes(needle) ||
      laneWord(facet.badge).includes(needle),
    );
    const matchesLane = lanes.size === 0 || node.facets.some((facet) => lanes.has(facet.badge));
    return matchesText && matchesLane && (showSystem || !node.facets.every((facet) => facet.system));
  });
};

export const isAutogenHandle = (handle?: string): boolean =>
  !!handle && handle.startsWith("autogen_");
