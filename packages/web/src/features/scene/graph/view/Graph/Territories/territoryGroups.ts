import { assertNever } from "@/shared/lib/assertNever";

/**
 * Where the scene's community numbering comes from: the node's `community` property, else
 * Louvain. Since #124 territories draw the Outline Grouping instead; this numbering remains the
 * inspector's "Group N of M" (`sceneGroups.ts`).
 */
export type TerritoryGroupSource = "community";

/** The slice of a node that grouping reads. */
export interface TerritoryNodeInput {
  id: string;
  properties?: Record<string, unknown> | undefined;
  /** The Dataset the node came from; absent counts as one unnamed Dataset. */
  sourceId?: string | undefined;
}

export interface TerritoryGroup {
  /** Position in `groups`, largest group first. The GPU draws this index. */
  index: number;
  /** Stable identity for the group across recomputes (`c:<community>` / `l:<louvain>`). */
  key: string;
  /** `community_name` when the data names the group, else "Group N" by size. */
  name: string;
  /** N in "Group N" (1 = the largest unnamed group); null when the data names the group. */
  ordinal: number | null;
  memberIds: string[];
}

export interface TerritoryGrouping {
  groups: TerritoryGroup[];
  /** Node id -> group index. A node with no territory is absent. */
  groupIndexByNode: Map<string, number>;
  /** How many groups are numbered ("Group 1" .. "Group M"): M in the inspector's "Group N of M". */
  numberedCount: number;
}

export interface ResolveTerritoryGroupsOptions {
  source: TerritoryGroupSource;
  /**
   * The scene's Louvain communities (node id -> community). Called at most
   * once, with the ids that need it, and only when some Dataset has no
   * `community` property at all, so a Graphify dataset never pays for Louvain.
   * Callers pass a topology-memoised source, never a fresh run per call.
   */
  louvain: (nodeIds: readonly string[]) => ReadonlyMap<string, number>;
}

interface GroupDraft {
  key: string;
  memberIds: string[];
  /** Named by the data itself, so a one-node group is still a real group. */
  fromData: boolean;
  names: Map<string, number>;
}

const communityValue = (properties: Record<string, unknown> | undefined): string | null => {
  const value = properties?.community;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
};

const communityName = (properties: Record<string, unknown> | undefined): string | null => {
  const value = properties?.community_name;
  return typeof value === "string" && value.trim() ? value.trim() : null;
};

/** The most common name, ties broken alphabetically so the pick never depends on input order. */
const mostCommon = (counts: ReadonlyMap<string, number>): string | null => {
  let best: string | null = null;
  let bestCount = 0;
  for (const [name, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && name < best)) {
      best = name;
      bestCount = count;
    }
  }
  return best;
};

const bySizeThenKey = (a: { key: string; memberIds: string[] }, b: { key: string; memberIds: string[] }) =>
  b.memberIds.length - a.memberIds.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/**
 * Group key for one node under the community source. A Dataset that carries
 * `community` on any node is grouped by it (the brief's "when the dataset has
 * it"); its nodes without one get no territory. Only Datasets with no
 * `community` at all fall back to Louvain.
 */
const draftCommunityGroups = (
  nodes: readonly TerritoryNodeInput[],
  louvain: (nodeIds: readonly string[]) => ReadonlyMap<string, number>,
): Map<string, GroupDraft> => {
  const datasetsWithCommunity = new Set<string>();
  for (const node of nodes) {
    if (communityValue(node.properties) !== null) datasetsWithCommunity.add(node.sourceId ?? "");
  }
  const needLouvain = nodes
    .filter((node) => !datasetsWithCommunity.has(node.sourceId ?? ""))
    .map((node) => node.id);
  const louvainAssignments: ReadonlyMap<string, number> =
    needLouvain.length > 0 ? louvain(needLouvain) : new Map();

  const drafts = new Map<string, GroupDraft>();
  for (const node of nodes) {
    const dataset = node.sourceId ?? "";
    const community = communityValue(node.properties);
    let key: string;
    let fromData = true;
    if (community !== null) {
      // Scoped by Dataset: community 1 of one import is not community 1 of another.
      key = `c:${dataset}|${community}`;
    } else if (datasetsWithCommunity.has(dataset)) {
      continue;
    } else {
      const assigned = louvainAssignments.get(node.id);
      if (assigned === undefined) continue;
      key = `l:${assigned}`;
      fromData = false;
    }

    let draft = drafts.get(key);
    if (!draft) {
      draft = { key, memberIds: [], fromData, names: new Map() };
      drafts.set(key, draft);
    }
    draft.memberIds.push(node.id);
    const name = communityName(node.properties);
    if (name) draft.names.set(name, (draft.names.get(name) ?? 0) + 1);
  }

  // A node Louvain left on its own is an isolated node, not a found cluster; a
  // territory for it is confetti. A one-node group the data names is kept.
  for (const [key, draft] of drafts) {
    if (!draft.fromData && draft.memberIds.length < 2) drafts.delete(key);
  }
  return drafts;
};

/**
 * Resolve the scene's territory groups. Pure: the same nodes (in any order)
 * and the same Louvain assignment always give the same groups, indices and
 * names. Groups come largest first; unnamed ones are "Group 1", "Group 2", ...
 * by size, numbered among themselves so named groups leave no gaps. This is
 * the app's ONE group numbering: the inspector reads it too (`sceneGroups.ts`).
 */
export const resolveTerritoryGroups = (
  nodes: readonly TerritoryNodeInput[],
  options: ResolveTerritoryGroupsOptions,
): TerritoryGrouping => {
  let drafts: Map<string, GroupDraft>;
  switch (options.source) {
    case "community":
      drafts = draftCommunityGroups(nodes, options.louvain);
      break;
    default:
      return assertNever(options.source);
  }

  const ordered = [...drafts.values()].sort(bySizeThenKey);
  let unnamed = 0;
  const groups: TerritoryGroup[] = ordered.map((draft, index) => {
    const named = mostCommon(draft.names);
    const ordinal = named === null ? ++unnamed : null;
    return {
      index,
      key: draft.key,
      name: named ?? `Group ${ordinal}`,
      ordinal,
      memberIds: draft.memberIds,
    };
  });

  const groupIndexByNode = new Map<string, number>();
  for (const group of groups) {
    for (const id of group.memberIds) groupIndexByNode.set(id, group.index);
  }
  return { groups, groupIndexByNode, numberedCount: unnamed };
};

/**
 * Group adjacency from the graph: two groups touch when any edge runs between
 * their members. Topology-only on purpose, so hues stay put while the layout
 * moves and the camera turns. Symmetric, sorted, no duplicates, no self links.
 */
export const buildGroupAdjacency = (
  groupIndexByNode: ReadonlyMap<string, number>,
  edges: Iterable<readonly [string, string]>,
  groupCount: number,
): number[][] => {
  const sets = Array.from({ length: groupCount }, () => new Set<number>());
  for (const [source, target] of edges) {
    const a = groupIndexByNode.get(source);
    const b = groupIndexByNode.get(target);
    if (a === undefined || b === undefined || a === b) continue;
    if (a >= groupCount || b >= groupCount) continue;
    sets[a]!.add(b);
    sets[b]!.add(a);
  }
  return sets.map((set) => [...set].sort((x, y) => x - y));
};
