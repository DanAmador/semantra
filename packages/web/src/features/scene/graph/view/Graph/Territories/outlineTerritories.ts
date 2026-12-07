import type { GroupingMembership } from "@/features/scene/derivation/groupings/groupingMembership";

/**
 * What territories draw for the Outline Grouping (#124), after the grouping prototype the owner
 * approved (`.scratch/hierarchy/prototypes/grouping-ui`):
 * - a **region** is an innermost Group: the Group at the end of a node's path. Each region is one
 *   territory on the map, with its own index on the GPU;
 * - a **family** is the region's top-level Group, and gives the hue. A nested Grouping's inner
 *   regions are tints and shades of their family's hue, and the boundary between two families is
 *   drawn heavier than the one between two regions of one family.
 *
 * A top-level Group that holds most of the Scene and has sub-Groups of its own key (a code
 * graph's `src` and its sub-folders) is a trunk, not a family: one hue for nearly everything says
 * nothing. Its sub-Groups of that key are the families then, as the prototype does for the
 * dominant top folder. The nodes that sit directly in a trunk stay in the trunk's own family,
 * whatever later key sorts them (`src`'s own files and their communities).
 *
 * Pure and deterministic: the same membership gives the same regions, families, indices and keys.
 */

/**
 * A top-level Group holding more than this share of the grouped nodes, with sub-Groups, is a
 * trunk (the sample's `src` holds 84%); so is such a sub-Group of a trunk. A sub-folder holding
 * a bare majority is still a family: its sibling families are too big to fold under it.
 */
export const TRUNK_SHARE = 0.75;

export interface TerritoryRegion {
  /** Position in `regions`, largest first. The GPU draws this index. */
  index: number;
  /** Stable key (`g:` + Group id): the hover card and the names know a region by it. */
  key: string;
  groupId: string;
  name: string;
  /** The Group's nesting level (0 = outermost). */
  level: number;
  /** Index of its family in `families`. */
  family: number;
  /** Its rank inside the family, largest first: 0 wears the family hue, the rest tints and shades. */
  shade: number;
  /** Nodes whose innermost Group this is, sorted by id. */
  memberIds: string[];
  /** It gathers Groups too small to stand alone ("other in ..."). */
  other: boolean;
}

export interface TerritoryFamily {
  index: number;
  /** Stable key (`f:` + Group id): hues are remembered by it. */
  key: string;
  groupId: string;
  name: string;
  /** Region indices, largest first. */
  regions: number[];
  /** Every node of its regions. */
  memberIds: string[];
  /** It gathers Groups too small to stand alone ("other in ..."). */
  other: boolean;
}

/** One territory (a region) or a whole family: what a name, a hover or a click is about. */
export interface TerritoryTarget {
  kind: "region" | "family";
  index: number;
}

export interface OutlineTerritories {
  regions: TerritoryRegion[];
  families: TerritoryFamily[];
  regionIndexByNode: Map<string, number>;
  /** Some family holds more than one region: hues come in families and names in two tiers. */
  nested: boolean;
}

type MembershipInput = Pick<GroupingMembership, "groups" | "membership">;

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const NO_HIDDEN: ReadonlySet<string> = new Set();

export const regionKey = (groupId: string): string => `g:${groupId}`;
export const familyKey = (groupId: string): string => `f:${groupId}`;

/**
 * `hidden`: Group ids whose territory is hidden (the Grouping line's `hiddenTerritories`, the
 * category eye in the legend). A node whose path passes through one seeds no territory and gets
 * no name; the node itself stays drawn. Hiding a family hides its inner regions.
 */
export const buildOutlineTerritories = (
  { groups, membership }: MembershipInput,
  hidden: ReadonlySet<string> = NO_HIDDEN,
): OutlineTerritories => {
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const keyIndexOf = (groupId: string | undefined) => (groupId === undefined ? -1 : groupById.get(groupId)?.keyIndex);
  /** Groups with sub-Groups of their own key (a folder with sub-folders). */
  const hasChildren = new Set<string>();
  for (const group of groups) {
    if (group.parentId !== null && keyIndexOf(group.parentId) === group.keyIndex) hasChildren.add(group.parentId);
  }

  const total = membership.size;
  const trunk = new Map<string, boolean>();
  const isTrunk = (groupId: string): boolean => {
    const known = trunk.get(groupId);
    if (known !== undefined) return known;
    const group = groupById.get(groupId);
    const parentIsTrunk = group?.parentId == null ? true : isTrunk(group.parentId);
    const value =
      group !== undefined && parentIsTrunk && hasChildren.has(groupId) && group.memberCount > TRUNK_SHARE * total;
    trunk.set(groupId, value);
    return value;
  };

  /** Down the path past trunks, but only into sub-Groups of the trunk's own key. */
  const familyOnPath = (path: readonly string[]): string => {
    let family = path[0]!;
    for (let index = 0; index < path.length; index += 1) {
      family = path[index]!;
      if (!isTrunk(family)) break;
      const next = path[index + 1];
      if (next === undefined || keyIndexOf(next) !== keyIndexOf(family)) break;
    }
    return family;
  };

  // Each region's members, and each region's family.
  const membersOf = new Map<string, string[]>();
  const familyOf = new Map<string, string>();
  for (const [nodeId, path] of membership) {
    const innermost = path[path.length - 1];
    if (innermost === undefined) continue;
    if (hidden.size > 0 && path.some((groupId) => hidden.has(groupId))) continue;
    const members = membersOf.get(innermost);
    if (members) members.push(nodeId);
    else membersOf.set(innermost, [nodeId]);
    if (!familyOf.has(innermost)) familyOf.set(innermost, familyOnPath(path));
  }
  for (const members of membersOf.values()) members.sort(byCode);

  const bySize = (a: [string, string[]], b: [string, string[]]) => b[1].length - a[1].length || byCode(a[0], b[0]);
  const orderedRegions = [...membersOf.entries()].sort(bySize);

  const familyMembers = new Map<string, number>();
  for (const [groupId, members] of orderedRegions) {
    const family = familyOf.get(groupId)!;
    familyMembers.set(family, (familyMembers.get(family) ?? 0) + members.length);
  }
  const orderedFamilies = [...familyMembers.entries()].sort((a, b) => b[1] - a[1] || byCode(a[0], b[0]));
  const familyIndex = new Map(orderedFamilies.map(([groupId], index) => [groupId, index]));

  const families: TerritoryFamily[] = orderedFamilies.map(([groupId], index) => ({
    index,
    key: familyKey(groupId),
    groupId,
    name: groupById.get(groupId)?.label ?? groupId,
    regions: [],
    memberIds: [],
    other: groupById.get(groupId)?.other ?? false,
  }));

  const regionIndexByNode = new Map<string, number>();
  const regions: TerritoryRegion[] = orderedRegions.map(([groupId, memberIds], index) => {
    const family = families[familyIndex.get(familyOf.get(groupId)!)!]!;
    const shade = family.regions.length;
    family.regions.push(index);
    for (const id of memberIds) {
      family.memberIds.push(id);
      regionIndexByNode.set(id, index);
    }
    const group = groupById.get(groupId);
    return {
      index,
      key: regionKey(groupId),
      groupId,
      name: group?.label ?? groupId,
      level: group?.level ?? 0,
      family: family.index,
      shade,
      memberIds,
      other: group?.other ?? false,
    };
  });

  return {
    regions,
    families,
    regionIndexByNode,
    nested: families.some((family) => family.regions.length > 1),
  };
};
