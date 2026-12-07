import type { GroupingCharacter, GroupingSpec } from "@/entities/query/model/grouping";
import type {
  GroupingGroup,
  GroupingMembership,
} from "@/features/scene/derivation/groupings/groupingMembership";

/**
 * The legend's rows (#129, the prototype's A-style list): every Group with its size, largest
 * first among its siblings, nested Groups indented under their parent. Pure over the engine's
 * membership, so the Groups tab and the tests read one answer.
 */

export interface LegendGroup {
  id: string;
  name: string;
  /** Nodes in the Group, its sub-Groups' included. */
  count: number;
  /** 0 for the outermost Groups. */
  depth: number;
  parentId: string | null;
  childCount: number;
  /** Category Groups hide only their territory; structural ones hide their members too. */
  character: GroupingCharacter;
  other: boolean;
}

const bySize = (a: GroupingGroup, b: GroupingGroup): number =>
  Number(a.other) - Number(b.other) || b.memberCount - a.memberCount || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0);

/**
 * Every Group, depth first: a parent, then its sub-Groups; siblings by size, "other" last. Bands
 * (#211) keep the order the engine gives them, the range's: lowest first, "no value" last. So
 * do a Grouping by query lines' Groups (pass the `spec`): the lines' own order, "In no query" last.
 */
export const legendTree = ({
  groups,
  spec,
}: Pick<GroupingMembership, "groups"> & { spec?: Pick<GroupingSpec, "keys"> }): LegendGroup[] => {
  const engineOrder = new Map(groups.map((group, index) => [group.id, index]));
  const keepsEngineOrder = (group: GroupingGroup): boolean =>
    group.tone !== undefined || spec?.keys[group.keyIndex]?.kind === "queries";
  const siblingOrder = (a: GroupingGroup, b: GroupingGroup): number =>
    keepsEngineOrder(a) && keepsEngineOrder(b) ? engineOrder.get(a.id)! - engineOrder.get(b.id)! : bySize(a, b);
  const children = new Map<string | null, GroupingGroup[]>();
  const known = new Set(groups.map((group) => group.id));
  for (const group of groups) {
    const parent = group.parentId !== null && known.has(group.parentId) ? group.parentId : null;
    const siblings = children.get(parent);
    if (siblings) siblings.push(group);
    else children.set(parent, [group]);
  }
  const rows: LegendGroup[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const group of [...(children.get(parent) ?? [])].sort(siblingOrder)) {
      rows.push({
        id: group.id,
        name: group.label,
        count: group.memberCount,
        depth,
        parentId: parent,
        childCount: children.get(group.id)?.length ?? 0,
        character: group.character,
        other: group.other,
      });
      visit(group.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
};

export interface LegendViewOptions {
  /** Parents whose sub-Groups show. */
  expanded: ReadonlySet<string>;
  /** Case-insensitive; a match shows its parents too. */
  filter: string;
  /** Top-level rows shown before "Show N smaller Groups". Ignored while filtering. */
  limit: number;
}

export interface LegendView {
  rows: LegendGroup[];
  /** Top-level Groups past the limit. */
  moreCount: number;
}

export const legendView = (tree: readonly LegendGroup[], options: LegendViewOptions): LegendView => {
  const needle = options.filter.trim().toLowerCase();
  const byId = new Map(tree.map((row) => [row.id, row]));
  const ancestorsOf = (row: LegendGroup): string[] => {
    const out: string[] = [];
    let parent = row.parentId;
    while (parent !== null) {
      out.push(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
    return out;
  };

  if (needle) {
    const keep = new Set<string>();
    for (const row of tree) {
      if (!row.name.toLowerCase().includes(needle)) continue;
      keep.add(row.id);
      for (const ancestor of ancestorsOf(row)) keep.add(ancestor);
    }
    return { rows: tree.filter((row) => keep.has(row.id)), moreCount: 0 };
  }

  const rows: LegendGroup[] = [];
  const shownTop = new Set<string>();
  let moreCount = 0;
  for (const row of tree) {
    if (row.depth === 0) {
      if (shownTop.size >= options.limit) {
        moreCount += 1;
        continue;
      }
      shownTop.add(row.id);
      rows.push(row);
      continue;
    }
    const ancestors = ancestorsOf(row);
    const topId = ancestors.at(-1);
    if (topId !== undefined && shownTop.has(topId) && ancestors.every((ancestor) => options.expanded.has(ancestor))) {
      rows.push(row);
    }
  }
  return { rows, moreCount };
};

/** Each Group's member node ids, sub-Groups' included, in membership order. */
export const groupMembers = ({
  membership,
}: Pick<GroupingMembership, "membership">): Map<string, string[]> => {
  const members = new Map<string, string[]>();
  for (const [nodeId, path] of membership) {
    for (const groupId of path) {
      const list = members.get(groupId);
      if (list) list.push(nodeId);
      else members.set(groupId, [nodeId]);
    }
  }
  return members;
};

/** How many territories the Grouping draws: the distinct innermost Groups its nodes end in. */
export const regionCount = ({ membership }: Pick<GroupingMembership, "membership">): number => {
  const innermost = new Set<string>();
  for (const path of membership.values()) {
    const last = path[path.length - 1];
    if (last !== undefined) innermost.add(last);
  }
  return innermost.size;
};

/** A Group holding more than this share of the grouped nodes, with sub-Groups, is a trunk. */
const TRUNK_SHARE = 0.5;

/**
 * The Groups the legend opens by default: trunks, the Groups that hold most of the grouped nodes
 * and have sub-Groups (a code graph's `src`), down the chain. One row for nearly everything says
 * nothing, so its sub-Groups show instead; the map's names treat a trunk the same way.
 */
export const trunkGroupIds = (tree: readonly LegendGroup[]): Set<string> => {
  const total = tree.reduce((sum, row) => (row.depth === 0 ? sum + row.count : sum), 0);
  const trunks = new Set<string>();
  for (const row of tree) {
    const parentIsTrunk = row.parentId === null || trunks.has(row.parentId);
    if (parentIsTrunk && row.childCount > 0 && row.count > TRUNK_SHARE * total) trunks.add(row.id);
  }
  return trunks;
};
