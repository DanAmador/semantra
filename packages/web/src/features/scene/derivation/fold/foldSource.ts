import type { FoldSource, FoldSourceLink, FoldSourceNode } from "./foldPlan";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * The brain's graph as the fold plan reads it: every node (hidden ones too, so hiding a kind
 * never changes which Group a node folds into) and every link with its key. One object per
 * topology version, and the SAME object across versions that changed nothing the plan reads
 * (a property edit, a label enriched on hover are version bumps), so the plan's memo holds and
 * the projection keeps its fold links.
 */
const cache = new WeakMap<GraphologyBrain, { version: number; source: FoldSource }>();

const sameNodes = (a: readonly FoldSourceNode[], b: readonly FoldSourceNode[]): boolean =>
  a.length === b.length && a.every((node, at) => node.id === b[at]!.id && node.label === b[at]!.label);

const sameLinks = (a: readonly FoldSourceLink[], b: readonly FoldSourceLink[]): boolean =>
  a.length === b.length &&
  a.every((link, at) => {
    const other = b[at]!;
    return (
      link.key === other.key &&
      link.source === other.source &&
      link.target === other.target &&
      link.type === other.type &&
      link.weight === other.weight
    );
  });

export const foldSourceOf = (brain: GraphologyBrain): FoldSource => {
  const version = brain.topologyVersion;
  const cached = cache.get(brain);
  if (cached && cached.version === version) return cached.source;
  const nodes: FoldSourceNode[] = [];
  brain.graph.forEachNode((id, attrs) => {
    nodes.push({ id, label: attrs.label ?? null });
  });
  const links: FoldSourceLink[] = [];
  brain.graph.forEachEdge((key, attrs, source, target) => {
    const weight = (attrs as { weight?: unknown }).weight;
    links.push({
      key,
      source,
      target,
      type: attrs.type ?? null,
      weight: typeof weight === "number" && Number.isFinite(weight) ? weight : null,
    });
  });
  const unchanged = cached && sameNodes(cached.source.nodes, nodes) && sameLinks(cached.source.links, links);
  const source: FoldSource = unchanged ? cached.source : { nodes, links };
  cache.set(brain, { version, source });
  return source;
};
