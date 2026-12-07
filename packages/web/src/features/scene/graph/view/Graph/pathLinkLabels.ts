import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { Effector, Source } from "@/entities/query/model/derivedQuery";
import { foldNodeName } from "@/features/scene/derivation/fold/foldHubLabel";
import { foldLinkById } from "@/features/scene/derivation/fold/foldLinkHover";
import { foldLinkLabelText } from "@/features/scene/derivation/fold/foldLinkLabel";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";

/** A found path names at most this many of its links; a long route would bury the scene in pills. */
export const PATH_LINK_LABEL_CAP = 30;

/** One relation label for a link of a shown path. */
export interface PathLinkLabel {
  /** The edge key. */
  key: string;
  /** The relation name (the link's `type`). */
  label: string;
  sourceId: string;
  targetId: string;
  curvature: number;
}

type Graph = GraphologyBrain["graph"];

/** One link as a label: its relation, or (`nameless`) its key when it has no relation. Null when the link is gone. */
export const edgeLinkLabel = (graph: Graph, key: string, nameless?: "key"): PathLinkLabel | null => {
  let attrs: Record<string, unknown>;
  let source: string;
  let target: string;
  try {
    attrs = graph.getEdgeAttributes(key) as unknown as Record<string, unknown>;
    const ends = graph.extremities(key);
    source = String((attrs.source as string | undefined) ?? ends[0]);
    target = String((attrs.target as string | undefined) ?? ends[1]);
  } catch {
    return null;
  }
  const type = attrs.type;
  const named = typeof type === "string" && type !== "";
  if (!named && nameless !== "key") return null;
  return {
    key,
    label: named ? type : key,
    sourceId: source,
    targetId: target,
    curvature: typeof attrs.curvature === "number" ? attrs.curvature : 0,
  };
};

/**
 * The label of a hovered link: a fold link's connections and relations (it is no brain edge), any
 * other link's relation, or its key when it has none. Null when the link is gone.
 */
export const hoverLinkLabel = (brain: GraphologyBrain, key: string): PathLinkLabel | null => {
  const folded = foldLinkById(brain, key);
  if (!folded) return edgeLinkLabel(brain.graph, key, "key");
  return {
    key,
    label: foldLinkLabelText(folded, (id) => foldNodeName(brain, id)),
    sourceId: folded.source,
    targetId: folded.target,
    curvature: 0,
  };
};

/** A shown path: its nodes in route order, and (when known) the route's own links. */
export interface PathRoute {
  nodes: Iterable<string>;
  edges?: Iterable<string>;
}

/** The `path` Source of a path Query, with the Effectors its Query applies after. */
export interface PathProducer {
  source: Source;
  effectors: Effector[];
}

/**
 * The routes path Queries draw: what the derivation resolves for them, from its per-topology
 * cache (so a route already found for painting is not found again), Effectors applied.
 */
export const pathQueryRoutes = (brain: GraphologyBrain, producers: readonly PathProducer[]): PathRoute[] =>
  producers.map(({ source, effectors }) => {
    const { nodes, edges } = evaluatePipelineCached(brain, source, effectors);
    return { nodes, edges };
  });

/** Whether two label lists are the same links: same ends and curve, same relation, same order. */
export const sameLabels = (a: readonly PathLinkLabel[], b: readonly PathLinkLabel[]): boolean =>
  a.length === b.length &&
  a.every((l, i) => {
    const o = b[i]!;
    return (
      l.key === o.key &&
      l.label === o.label &&
      l.sourceId === o.sourceId &&
      l.targetId === o.targetId &&
      l.curvature === o.curvature
    );
  });

/** At most this many relation names are written out on a label; the rest are counted. */
const NAMES_SHOWN = 2;

/** One label for the links joining a pair of nodes (the lowest key stands for the pair). */
const pairLabel = (graph: Graph, linkKeys: string[]): PathLinkLabel | null => {
  const found = [...linkKeys]
    .sort()
    .map((key) => edgeLinkLabel(graph, key))
    .filter((l): l is PathLinkLabel => l !== null);
  if (found.length === 0) return null;
  const names = [...new Set(found.map((l) => l.label))];
  const label =
    names.slice(0, NAMES_SHOWN).join(" \u00b7 ") +
    (names.length > NAMES_SHOWN ? ` +${names.length - NAMES_SHOWN}` : "");
  return { ...found[0]!, label };
};

/**
 * The links joining the nodes of a bare set, grouped by unordered pair of nodes. A found path is
 * a shortest one, so it has no chords: every link between two of its nodes is the path. Nodes are
 * walked fewest-links first and each looks only for links to the nodes after it, so a hub is
 * never walked for links the others already found, and the walk stops at the cap.
 */
const linksWithin = (graph: Graph, nodes: Iterable<string>): string[][] => {
  const present = [...new Set(nodes)].filter((id) => graph.hasNode(id));
  const walked = present.map((id) => ({ id, edges: graph.edges(id) })).sort((a, b) => a.edges.length - b.edges.length);
  const remaining = new Set(present);
  const pairs = new Map<string, string[]>();
  for (const { id, edges } of walked) {
    remaining.delete(id);
    if (remaining.size === 0) break;
    for (const key of edges) {
      const [s, t] = graph.extremities(key);
      const other = String(s) === id ? String(t) : String(s);
      if (other === id || !remaining.has(other)) continue;
      const pair = id < other ? `${id}\0${other}` : `${other}\0${id}`;
      const group = pairs.get(pair);
      if (group) group.push(String(key));
      else if (pairs.size >= PATH_LINK_LABEL_CAP) return [...pairs.values()];
      else pairs.set(pair, [String(key)]);
    }
  }
  return [...pairs.values()];
};

/**
 * The relation labels of the shown path(s), at most {@link PATH_LINK_LABEL_CAP}. A route that
 * knows its own links (a path Query's evaluation) is labelled by exactly those, in route order,
 * whatever `isPath` says. A bare node set (a fetched path, whose order is not trusted) is labelled
 * by every link between two of its nodes, one label a pair of nodes: parallel links give one label
 * that joins their relation names (two, then a count).
 */
export const pathLinkLabels = (brain: GraphologyBrain, routes: readonly PathRoute[]): PathLinkLabel[] => {
  const { graph } = brain;
  const labels: PathLinkLabel[] = [];
  const seen = new Set<string>();

  const push = (label: PathLinkLabel | null): boolean => {
    if (label && !seen.has(label.key)) {
      seen.add(label.key);
      labels.push(label);
    }
    return labels.length >= PATH_LINK_LABEL_CAP;
  };

  for (const route of routes) {
    const own = route.edges ? [...route.edges] : [];
    if (own.length > 0) {
      const pairs = new Map<string, string[]>();
      for (const key of own) {
        if (!graph.hasEdge(key)) continue;
        const [s, t] = graph.extremities(key);
        const pair = s < t ? `${s}\0${t}` : `${t}\0${s}`;
        const group = pairs.get(pair);
        if (group) group.push(key);
        else pairs.set(pair, [key]);
      }
      for (const group of pairs.values()) {
        if (push(pairLabel(graph, group))) return labels;
      }
      continue;
    }
    for (const group of linksWithin(graph, route.nodes)) {
      if (push(pairLabel(graph, group))) return labels;
    }
  }
  return labels;
};

/**
 * The hovered link's own label, unless the path already names that link: a hovered path link
 * shows one label, not two.
 */
export const hoverEdgeLabelKey = (
  hoveredEdgeKey: string | null,
  pathLabels: readonly Pick<PathLinkLabel, "key">[],
): string | null =>
  hoveredEdgeKey !== null && !pathLabels.some((l) => l.key === hoveredEdgeKey) ? hoveredEdgeKey : null;

interface Vec3Out {
  set(x: number, y: number, z: number): unknown;
}

/**
 * Where a link's label sits: the midpoint of its curve, read from the node position buffer
 * (four floats a node) at the two nodes' slots. Writes into `out`, allocating nothing.
 */
export const edgeLabelMidpoint = (
  positions: ArrayLike<number>,
  sourceSlot: number,
  targetSlot: number,
  curvature: number,
  out: Vec3Out,
): void => {
  const sx = positions[sourceSlot * 4] ?? 0;
  const sy = positions[sourceSlot * 4 + 1] ?? 0;
  const sz = positions[sourceSlot * 4 + 2] ?? 0;
  const ex = positions[targetSlot * 4] ?? 0;
  const ey = positions[targetSlot * 4 + 1] ?? 0;
  const ez = positions[targetSlot * 4 + 2] ?? 0;

  const mx = (sx + ex) / 2;
  const my = (sy + ey) / 2;
  const mz = (sz + ez) / 2;
  const dx = ex - sx;
  const dy = ey - sy;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const dist = Math.sqrt(dx * dx + dy * dy + (ez - sz) * (ez - sz));
  const cpx = mx + (-dy / len) * dist * curvature;
  const cpy = my + (dx / len) * dist * curvature;

  // Quadratic Bezier at t=0.5: 0.25*P0 + 0.5*P1 + 0.25*P2
  out.set(0.25 * sx + 0.5 * cpx + 0.25 * ex, 0.25 * sy + 0.5 * cpy + 0.25 * ey, 0.25 * sz + 0.5 * mz + 0.25 * ez);
};
