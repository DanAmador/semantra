import type { GroupingMembership } from "../groupings/groupingMembership";

import type { GroupingKey } from "@/entities/query/model/grouping";

/**
 * The Group tree a fold climbs (ticket semantra/supernodes/041): which foldable Groups hold a
 * node, from the coarsest down, and at which rung each folds. Pure data, no store.
 *
 * - A Grouping whose only key is Communities takes Louvain's pruned levels from the grouping
 *   Worker (`louvainFoldHierarchy`): rung 1 is the finest kept level, rung R the coarsest, which
 *   is the partition the Scene draws.
 * - Any other key list takes its own Group tree (`membershipFoldHierarchy`: Folder, relation and
 *   `then` already nest), folded by height, so a ragged tree folds its leaf-most Groups first. A
 *   flat key has one rung.
 *
 * A foldable Group holds two or more nodes. "other" Groups and a node alone in its cluster are
 * not foldable: such a node shows as its finer Group, or as itself. A rung that would change
 * nothing is left out (`skipEmptyRungs`), so every press shows something new.
 */

export interface FoldGroup {
  /** The Group's id: the one a line's `fold` (`open`, `shut`), `groupColors` and `hiddenTerritories` name. */
  id: string;
  /** 1 is the finest rung. A coarser Group has a higher rung than every Group inside it. */
  rung: number;
  /** The nearest foldable Group holding this one; null at the top. */
  parentId: string | null;
  /** Every node in the Group, its sub-Groups' included, sorted by code. */
  members: readonly string[];
  /**
   * The name the Scene gives the Group (the legend's, a territory's): what its hub's label reads.
   * A finer Louvain rung is not drawn, so it has none, and its hub is named after itself.
   */
  label?: string;
}

export interface FoldHierarchy {
  /** How many rungs there are; 0 when nothing can fold. */
  readonly rungs: number;
  readonly groups: ReadonlyMap<string, FoldGroup>;
  /** The foldable Groups holding a node, coarsest first; empty for a node in none. */
  chainOf: (nodeId: string) => readonly string[];
  /** The node's Group at exactly that rung, or null (a ragged tree has gaps). */
  groupAt: (nodeId: string, rung: number) => string | null;
  rungOf: (groupId: string) => number;
  parentOf: (groupId: string) => string | null;
  childrenOf: (groupId: string) => readonly string[];
  memberCount: (groupId: string) => number;
  /** The Group's name, or null when the Scene draws none for it. */
  labelOf: (groupId: string) => string | null;
}

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const createHierarchy = (
  groups: ReadonlyMap<string, FoldGroup>,
  chainOf: (nodeId: string) => readonly string[]
): FoldHierarchy => {
  let rungs = 0;
  const children = new Map<string, string[]>();
  for (const group of groups.values()) {
    if (group.rung > rungs) rungs = group.rung;
    if (group.parentId === null) continue;
    const siblings = children.get(group.parentId);
    if (siblings) siblings.push(group.id);
    else children.set(group.parentId, [group.id]);
  }
  return {
    rungs,
    groups,
    chainOf,
    groupAt: (nodeId, rung) => chainOf(nodeId).find((id) => groups.get(id)?.rung === rung) ?? null,
    rungOf: (groupId) => groups.get(groupId)?.rung ?? 0,
    parentOf: (groupId) => groups.get(groupId)?.parentId ?? null,
    childrenOf: (groupId) => children.get(groupId) ?? [],
    memberCount: (groupId) => groups.get(groupId)?.members.length ?? 0,
    labelOf: (groupId) => groups.get(groupId)?.label ?? null,
  };
};

export const NO_FOLD_HIERARCHY: FoldHierarchy = createHierarchy(new Map(), () => []);

/**
 * Closes the rungs that change nothing (owner ruling 2026-10-28, ticket semantra/supernodes/045),
 * so every press of Collapse changes what is shown. A rung is empty when each of its Groups holds
 * exactly what one Group of the rung below holds: a directory with one subdirectory and no files
 * of its own, a Louvain level that only repeats the finer one. Louvain's 25 percent rule keeps
 * its own levels apart; a Folder or `then` tree has no such rule, so this is where it bites.
 *
 * A Group that only repeats its child is merged with it: the outer Group keeps its id (the top
 * rung's is the one the Scene draws, and what a line saved names), the inner id goes, and the
 * Group takes the child's rung and children. A rung where even one Group holds more stays whole.
 * The rungs that are left are numbered 1 to R again. Returns the same hierarchy when none closes.
 */
export const skipEmptyRungs = (hierarchy: FoldHierarchy): FoldHierarchy => {
  if (hierarchy.rungs < 2) return hierarchy;
  const groups = new Map(hierarchy.groups);
  const gone = new Set<string>();
  for (let rung = 2; rung <= hierarchy.rungs; rung += 1) {
    const children = new Map<string, string[]>();
    for (const group of groups.values()) {
      if (group.parentId === null) continue;
      const siblings = children.get(group.parentId);
      if (siblings) siblings.push(group.id);
      else children.set(group.parentId, [group.id]);
    }
    const at = [...groups.values()].filter((group) => group.rung === rung);
    const twins = new Map<string, string>();
    for (const group of at) {
      // Children are nested in their parent, so one as large as the parent holds the same nodes.
      const twin = children.get(group.id)?.find((id) => groups.get(id)!.members.length === group.members.length);
      if (twin !== undefined) twins.set(group.id, twin);
    }
    if (at.length === 0 || twins.size < at.length) continue;
    for (const group of at) {
      const twin = groups.get(twins.get(group.id)!)!;
      groups.delete(twin.id);
      gone.add(twin.id);
      groups.set(group.id, { ...group, rung: twin.rung });
      for (const id of children.get(twin.id) ?? []) groups.set(id, { ...groups.get(id)!, parentId: group.id });
    }
  }
  const used = [...new Set([...groups.values()].map((group) => group.rung))].sort((a, b) => a - b);
  if (gone.size === 0 && used.length === hierarchy.rungs) return hierarchy;
  const renumbered = new Map(used.map((rung, index) => [rung, index + 1]));
  for (const [id, group] of groups) groups.set(id, { ...group, rung: renumbered.get(group.rung)! });
  const chainOf = gone.size === 0 ? hierarchy.chainOf : (nodeId: string) => hierarchy.chainOf(nodeId).filter((id) => !gone.has(id));
  return createHierarchy(groups, chainOf);
};

/** Louvain's kept levels as the grouping Worker returns them (`AlgorithmRungs`). */
export interface LouvainRungs {
  /** Node ids, sorted: the order every level is parallel to. */
  nodes: readonly string[];
  /** Each level's cluster per node, finest first; the last is the partition the Scene draws. */
  levels: readonly ArrayLike<number>[];
}

/**
 * Louvain's levels as a Group tree. A cluster of 2 or more nodes is a Group. The top rung keeps
 * the id the Scene draws (`louvain:<smallest member id>`, so what a line saved keeps working); a
 * finer rung's Group is `louvain@<d>:<smallest member id>`, `d` its distance below the top. The
 * level has to be in the id: a coarser Group's smallest member is the smallest member of one of
 * its finer Groups, so without it every coarser Group would share an id with a child.
 */
export const louvainFoldHierarchy = (
  { nodes, levels }: LouvainRungs,
  /** The Scene's names for Groups, by id: the top rung's are drawn; a finer rung's are not. */
  names: ReadonlyMap<string, string> = new Map()
): FoldHierarchy => {
  const top = levels.length - 1;
  const groups = new Map<string, FoldGroup>();
  // Per level: a cluster's number to its Group id (clusters under 2 nodes have none).
  const idOfCluster: Map<number, string>[] = [];
  const firstMember: Map<string, number> = new Map();
  levels.forEach((level, at) => {
    const members = new Map<number, string[]>();
    const first = new Map<number, number>();
    nodes.forEach((id, index) => {
      const cluster = level[index];
      if (cluster === undefined || cluster < 0) return;
      const list = members.get(cluster);
      if (list) list.push(id);
      else {
        members.set(cluster, [id]);
        first.set(cluster, index);
      }
    });
    const ids = new Map<number, string>();
    const distance = top - at;
    for (const [cluster, list] of members) {
      if (list.length < 2) continue;
      list.sort(byCode);
      const smallest = list[0]!;
      const id = distance === 0 ? `louvain:${smallest}` : `louvain@${distance}:${smallest}`;
      ids.set(cluster, id);
      firstMember.set(id, first.get(cluster)!);
      const label = names.get(id);
      groups.set(id, { id, rung: at + 1, parentId: null, members: list, ...(label !== undefined ? { label } : {}) });
    }
    idOfCluster.push(ids);
  });
  // A Group's parent is the next rung's Group of any member: the levels are nested by construction.
  levels.forEach((_, at) => {
    if (at === top) return;
    const coarser = levels[at + 1]!;
    for (const id of idOfCluster[at]!.values()) {
      const group = groups.get(id)!;
      const parent = idOfCluster[at + 1]!.get(coarser[firstMember.get(id)!]!);
      if (parent !== undefined) groups.set(id, { ...group, parentId: parent });
    }
  });
  const indexOf = new Map(nodes.map((id, index) => [id, index]));
  const hierarchy = createHierarchy(groups, (nodeId) => {
    const index = indexOf.get(nodeId);
    if (index === undefined) return [];
    const chain: string[] = [];
    for (let at = top; at >= 0; at -= 1) {
      const id = idOfCluster[at]!.get(levels[at]![index]!);
      if (id !== undefined) chain.push(id);
    }
    return chain;
  });
  return skipEmptyRungs(hierarchy);
};

/**
 * A Grouping's own Group tree, folded by height: a Group folds at rung `height + 1`, `height`
 * counting the levels of foldable Groups below it, so the leaf-most Groups fold first on a ragged
 * tree. "other" Groups and Groups of a single node are not foldable.
 */
export const membershipFoldHierarchy = (membership: GroupingMembership): FoldHierarchy => {
  const foldable = new Map(
    membership.groups.filter((group) => !group.other && group.memberCount >= 2).map((group) => [group.id, group])
  );
  if (foldable.size === 0) return NO_FOLD_HIERARCHY;
  const members = new Map<string, string[]>();
  const chains = new Map<string, string[]>();
  for (const [nodeId, path] of membership.membership) {
    const chain = path.filter((id) => foldable.has(id));
    if (chain.length === 0) continue;
    chains.set(nodeId, chain);
    for (const id of chain) {
      const list = members.get(id);
      if (list) list.push(nodeId);
      else members.set(id, [nodeId]);
    }
  }
  const drawnParent = new Map(membership.groups.map((group) => [group.id, group.parentId]));
  const parentOf = new Map<string, string | null>();
  for (const group of foldable.values()) {
    // The nearest foldable Group above: a Group of one node in between is skipped.
    let parent = group.parentId;
    while (parent !== null && !foldable.has(parent)) parent = drawnParent.get(parent) ?? null;
    parentOf.set(group.id, parent);
  }
  // `groups` lists parents before their children, so the reverse visits children first.
  const height = new Map<string, number>();
  for (const group of [...foldable.values()].reverse()) {
    const own = height.get(group.id) ?? 0;
    height.set(group.id, own);
    const parent = parentOf.get(group.id) ?? null;
    if (parent !== null) height.set(parent, Math.max(height.get(parent) ?? 0, own + 1));
  }
  const groups = new Map<string, FoldGroup>();
  for (const group of foldable.values()) {
    groups.set(group.id, {
      id: group.id,
      rung: (height.get(group.id) ?? 0) + 1,
      parentId: parentOf.get(group.id) ?? null,
      members: (members.get(group.id) ?? []).sort(byCode),
      label: group.label,
    });
  }
  return skipEmptyRungs(createHierarchy(groups, (nodeId) => chains.get(nodeId) ?? []));
};

/** Whether the keys are Communities alone, the only key list that uses Louvain's levels. */
export const isCommunitiesAlone = (keys: readonly GroupingKey[]): boolean =>
  keys.length === 1 && keys[0]!.kind === "algorithm" && keys[0]!.algorithm === "louvain";

/**
 * The hierarchy a Grouping folds by: Louvain's levels for Communities alone, else the Grouping's
 * own Group tree. Nothing before an algorithm key's first result, or when the Grouping cannot run.
 */
export const foldHierarchyFor = (
  keys: readonly GroupingKey[],
  membership: GroupingMembership,
  rungs: LouvainRungs | null
): FoldHierarchy => {
  if (membership.unavailable !== undefined || membership.pending === "first") return NO_FOLD_HIERARCHY;
  if (isCommunitiesAlone(keys)) {
    return rungs ? louvainFoldHierarchy(rungs, new Map(membership.groups.map((group) => [group.id, group.label]))) : NO_FOLD_HIERARCHY;
  }
  return membershipFoldHierarchy(membership);
};

/** Whether two hierarchies hold the same Groups: ids, rungs, parents and members. */
export const sameFoldHierarchy = (a: FoldHierarchy, b: FoldHierarchy): boolean => {
  if (a === b) return true;
  if (a.rungs !== b.rungs || a.groups.size !== b.groups.size) return false;
  for (const [id, group] of a.groups) {
    const other = b.groups.get(id);
    if (!other || other.rung !== group.rung || other.parentId !== group.parentId || other.label !== group.label) return false;
    if (other.members.length !== group.members.length) return false;
    for (let at = 0; at < group.members.length; at += 1) if (other.members[at] !== group.members[at]) return false;
  }
  return true;
};
