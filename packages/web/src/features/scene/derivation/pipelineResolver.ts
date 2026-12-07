import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultEdgeKeys, queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import {
  pathStopSources,
  type Effector,
  type PredicateOp,
  type Source,
  type SourceDirection,
} from "@/entities/query/model/derivedQuery";
import { BRAIN_SCHEMA_ATTRS, comparePredicate, isDegreeAttr, readField } from "@/entities/query/model/orderSteps";
import { groupMemberIds } from "@/features/scene/derivation/groupings/groupMembers";
import { resolvePathRoute } from "@/features/scene/derivation/pathRoute";
import { assertNever } from "@/shared/lib/assertNever";


export interface ResolvedTargets {
  nodes: Set<string>;
  edges: Set<string>;
}

const emptyTargets = (): ResolvedTargets => ({
  nodes: new Set<string>(),
  edges: new Set<string>(),
});

export const resolveSource = (
  brain: GraphologyBrain,
  source: Source
): ResolvedTargets => {
  const graph = brain.graph;

  switch (source.kind) {
    case "all": {
      const nodes = new Set<string>();
      graph.forEachNode((nodeId) => nodes.add(nodeId));
      return { nodes, edges: new Set<string>() };
    }
    case "byId": {
      const nodes = new Set<string>();
      for (const id of source.ids) {
        if (graph.hasNode(id)) nodes.add(id);
      }
      return { nodes, edges: new Set<string>() };
    }
    case "byKind": {
      const nodes = new Set<string>();
      graph.forEachNode((nodeId, attributes) => {
        if ((attributes.type ?? null) === source.nodeKind) {
          nodes.add(nodeId);
        }
      });
      return { nodes, edges: new Set<string>() };
    }
    case "byEdgeId": {
      const edges = new Set<string>();
      for (const key of source.keys) {
        if (graph.hasEdge(key)) edges.add(key);
      }
      return { nodes: new Set<string>(), edges };
    }
    case "byEdge": {
      const direction = source.direction ?? "both";
      const nodes = new Set<string>();
      const edges = new Set<string>();
      graph.forEachEdge((edgeKey, attributes, sourceNode, targetNode) => {
        if ((attributes.type ?? null) !== source.edgeType) return;
        edges.add(edgeKey);
        if (direction !== "in") nodes.add(sourceNode);
        if (direction !== "out") nodes.add(targetNode);
      });
      return { nodes, edges };
    }
    case "byQueryResult": {
      // A query's links come with its nodes (#234), so a query built on a route reads the
      // route. With `minScore`, a link stays when a node at one of its ends passes.
      const nodes = queryResultNodeIds(source.queryId, source.minScore);
      const scored = source.minScore !== undefined && nodes !== queryResultNodeIds(source.queryId);
      const edges = new Set<string>();
      for (const key of queryResultEdgeKeys(source.queryId)) {
        if (!graph.hasEdge(key)) continue;
        if (scored) {
          const [from, to] = graph.extremities(key);
          if (!nodes.has(String(from)) && !nodes.has(String(to))) continue;
        }
        edges.add(key);
      }
      return { nodes, edges };
    }
    case "inGroup":
      return { nodes: groupMemberIds(brain, source.grouping, source.group), edges: new Set<string>() };
    case "not": {
      // Everything but the set. A set that holds links leaves every other link too, so the
      // complement of a route takes the links off it, a stray link between two of its nodes
      // included (#237). A set of nodes only leaves nodes only, as before.
      const all = resolveSource(brain, { kind: "all" });
      const excluded = resolveSource(brain, source.source);
      for (const id of excluded.nodes) all.nodes.delete(id);
      if (excluded.edges.size > 0) {
        graph.forEachEdge((key) => {
          if (!excluded.edges.has(key)) all.edges.add(key);
        });
      }
      return all;
    }
    case "and": {
      if (source.sources.length === 0) return emptyTargets();
      const sets = source.sources.map((sub) => resolveSource(brain, sub));
      return intersect(sets);
    }
    case "or": {
      const result = emptyTargets();
      for (const sub of source.sources) {
        const resolved = resolveSource(brain, sub);
        for (const id of resolved.nodes) result.nodes.add(id);
        for (const key of resolved.edges) result.edges.add(key);
      }
      return result;
    }
    case "path":
      return resolvePathRoute(brain, source);
    case "edgePattern": {
      const from = resolveSource(brain, source.from);
      const to = source.to ? resolveSource(brain, source.to) : null;
      const nodes = new Set<string>();
      const edges = new Set<string>();
      graph.forEachEdge((edgeKey, attributes, s, t) => {
        if (source.edgeType && (attributes.type ?? null) !== source.edgeType) return;
        const matchOut = from.nodes.has(s) && (!to || to.nodes.has(t));
        const matchIn = from.nodes.has(t) && (!to || to.nodes.has(s));
        if (source.direction === "out" && matchOut) {
          edges.add(edgeKey);
          nodes.add(s);
        } else if (source.direction === "in" && matchIn) {
          edges.add(edgeKey);
          nodes.add(t);
        } else if (source.direction === "both") {
          if (matchOut) {
            edges.add(edgeKey);
            nodes.add(s);
          }
          if (matchIn) {
            edges.add(edgeKey);
            nodes.add(t);
          }
        }
      });
      return { nodes, edges };
    }
    case "derive": {
      const base = resolveSource(brain, source.source);
      return applyEffectors(brain, base, source.effectors);
    }
    default:
      return assertNever(source);
  }
};

/**
 * Set intersection of resolved targets: iterate the smallest operand once and
 * test membership against the rest, since the result can be no larger than
 * the smallest input.
 */
const intersect = (sets: ResolvedTargets[]): ResolvedTargets => {
  if (sets.length === 0) return { nodes: new Set(), edges: new Set() };

  const intersectField = (
    pick: (s: ResolvedTargets) => Set<string>
  ): Set<string> => {
    let smallest = pick(sets[0]);
    for (let i = 1; i < sets.length; i++) {
      const s = pick(sets[i]);
      if (s.size < smallest.size) smallest = s;
    }
    const out = new Set<string>();
    for (const id of smallest) {
      if (sets.every((s) => pick(s).has(id))) out.add(id);
    }
    return out;
  };

  return {
    nodes: intersectField((s) => s.nodes),
    edges: intersectField((s) => s.edges),
  };
};

export const applyEffectors = (
  brain: GraphologyBrain,
  base: ResolvedTargets,
  effectors: Effector[]
): ResolvedTargets => {
  let current = base;
  for (const effector of effectors) {
    switch (effector.kind) {
      case "neighbors":
        current = {
          nodes: expandNeighbors(
            brain,
            current.nodes,
            effector.depth,
            effector.direction
          ),
          edges: current.edges,
        };
        break;
      case "filter":
        current = {
          nodes: filterByAttribute(
            brain,
            current.nodes,
            effector.attr,
            effector.op,
            effector.value
          ),
          edges: current.edges,
        };
        break;
      case "not": {
        const other = resolveSource(brain, effector.source);
        const nodes = new Set(current.nodes);
        for (const id of other.nodes) nodes.delete(id);
        current = { nodes, edges: current.edges };
        break;
      }
      case "and": {
        const other = resolveSource(brain, effector.source);
        const nodes = new Set<string>();
        for (const id of current.nodes) {
          if (other.nodes.has(id)) nodes.add(id);
        }
        current = { nodes, edges: current.edges };
        break;
      }
      case "or": {
        const other = resolveSource(brain, effector.source);
        const nodes = new Set(current.nodes);
        for (const id of other.nodes) nodes.add(id);
        current = { nodes, edges: current.edges };
        break;
      }
      default:
        return assertNever(effector);
    }
  }
  return current;
};

const filterByAttribute = (
  brain: GraphologyBrain,
  seeds: Set<string>,
  attr: string,
  op: PredicateOp,
  value: string
): Set<string> => {
  const graph = brain.graph;
  const result = new Set<string>();
  for (const node of seeds) {
    if (!graph.hasNode(node)) continue;
    const attrs = graph.getNodeAttributes(node) as unknown as Record<string, unknown>;
    if (comparePredicate(readField(attrs, attr), op, value)) result.add(node);
  }
  return result;
};

const expandNeighbors = (
  brain: GraphologyBrain,
  seeds: Set<string>,
  depth: number,
  direction: SourceDirection
): Set<string> => {
  const graph = brain.graph;
  const result = new Set(seeds);
  let frontier = new Set(seeds);

  for (let hop = 0; hop < depth; hop++) {
    const next = new Set<string>();
    for (const node of frontier) {
      if (!graph.hasNode(node)) continue;
      const neighborsList =
        direction === "out"
          ? graph.outNeighbors(node)
          : direction === "in"
            ? graph.inNeighbors(node)
            : graph.neighbors(node);
      for (const neighbor of neighborsList) {
        const neighborId = String(neighbor);
        if (!result.has(neighborId)) {
          result.add(neighborId);
          next.add(neighborId);
        }
      }
    }
    if (next.size === 0) break;
    frontier = next;
  }

  return result;
};

export const getFilterAttrs = (source: Source, effectors: Effector[]): Set<string> => {
  const attrs = new Set<string>();
  const walkSource = (s: Source) => {
    switch (s.kind) {
      case "byKind":
        attrs.add("type");
        break;
      case "byEdge":
        attrs.add("type");
        break;
      case "not":
        walkSource(s.source);
        break;
      case "and":
      case "or":
        s.sources.forEach(walkSource);
        break;
      case "derive":
        walkSource(s.source);
        s.effectors.forEach(walkEffector);
        break;
      case "path":
        pathStopSources(s).forEach(walkSource);
        break;
      default:
        // Deliberate catch-all: these source kinds never gate on a node
        // attribute, so there's no attr-version dependency to record.
        break;
    }
  };
  const walkEffector = (e: Effector) => {
    switch (e.kind) {
      case "filter": {
        if (isDegreeAttr(e.attr)) {
          attrs.add("edgeCount");
          break;
        }
        attrs.add(e.attr);
        // Only a non-schema name can fall back to `properties` (see `readField`, orderSteps.ts),
        // so only it depends on property edits; `[type = code]` stays cached when some
        // node's properties change.
        if (!BRAIN_SCHEMA_ATTRS.has(e.attr)) attrs.add("properties");
        break;
      }
      case "not":
      case "and":
      case "or":
        walkSource(e.source);
        break;
      default:
        // Deliberate catch-all: "neighbors" doesn't read a node attribute, so
        // it contributes no filter-attr dependency.
        break;
    }
  };
  walkSource(source);
  effectors.forEach(walkEffector);
  return attrs;
};
