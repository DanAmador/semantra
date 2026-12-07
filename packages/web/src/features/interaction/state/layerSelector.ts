import type { Source } from "@/entities/query/model/derivedQuery";

export interface SelectionSets {
  nodes: Set<string>;
  edges: Set<string>;
}

/**
 * Walk a source tree collecting the concrete node ids (`byId`) and edge keys
 * (`byEdgeId`) it pins. Used to read a selection layer's current contents back
 * out of its query so the next click can add/remove against it.
 */
export const readSelectionSets = (source: Source): SelectionSets => {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  const walk = (s: Source) => {
    switch (s.kind) {
      case "byId":
        s.ids.forEach((id) => nodes.add(id));
        break;
      case "byEdgeId":
        s.keys.forEach((key) => edges.add(key));
        break;
      case "and":
      case "or":
        s.sources.forEach(walk);
        break;
      case "not":
        walk(s.source);
        break;
      default:
        break;
    }
  };
  walk(source);
  return { nodes, edges };
};
