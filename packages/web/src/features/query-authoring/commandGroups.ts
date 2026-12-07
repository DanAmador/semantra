import { useMemo } from "react";

import { useGraphStore } from "@/entities/brain/store";
import type { CommandGroup } from "@/entities/query/command/text/queryTextTypes";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import { groupingLineMembership, groupNamePaths } from "@/features/scene/derivation/groupings/groupMembers";
import type { GroupingMembership } from "@/features/scene/derivation/groupings/groupingMembership";
import { useActiveGroupings } from "@/features/scene/derivation/groupings/useActiveGroupings";
import { groupMembers } from "@/features/shell/console/legendRows";

/**
 * The Groups `hide`, `show` and `highlight <group>` name in the palette and the Query composer
 * (#124): every Group of the Grouping, with the members the legend's eye acts on (its
 * sub-Groups' included), so a Group named there and its row in the legend give the same Query.
 */
export const commandGroupsOf = (result: GroupingResult): CommandGroup[] =>
  commandGroupsOfMembership(result, result.queryId);

const commandGroupsOfMembership = (
  membership: Pick<GroupingMembership, "groups" | "membership">,
  groupingQueryId: string
): CommandGroup[] => {
  const members = groupMembers(membership);
  const labelById = new Map(membership.groups.map((group) => [group.id, group.label]));
  // A path stop names a Group by its full name path (#238).
  const namePaths = groupNamePaths(membership.groups);
  return membership.groups.map((group) => {
    const parentName = group.parentId === null ? undefined : labelById.get(group.parentId);
    return {
      groupingQueryId,
      groupId: group.id,
      name: group.label,
      namePath: namePaths.get(group.id) ?? group.label,
      memberIds: members.get(group.id) ?? [],
      structural: group.character === "structural",
      ...(parentName === undefined ? {} : { parentName }),
    };
  });
};

const groupsByMembership = new WeakMap<GroupingMembership, CommandGroup[]>();

/**
 * The Groups of any Grouping line, on or off, from the Scene's graph now (#238): what a path stop
 * `@<handle>/"<name path>"` is read against. The same array while the line's membership is.
 */
export const commandGroupsOfLine = (groupingQueryId: string): readonly CommandGroup[] | undefined => {
  const membership = groupingLineMembership(useGraphStore.getState().brain, groupingQueryId);
  if (!membership) return undefined;
  let groups = groupsByMembership.get(membership);
  if (!groups) {
    groups = commandGroupsOfMembership(membership, groupingQueryId);
    groupsByMembership.set(membership, groups);
  }
  return groups;
};

/**
 * The parser context's Groups: the Grouping territories draw, else the one that arranges (Tree
 * mode with the outline switched off still shows its Groups). The same array while the
 * Grouping's result is the same, so the parser context keeps its identity while the user types.
 */
export const useCommandGroups = (): readonly CommandGroup[] | undefined => {
  const { outline, arrange } = useActiveGroupings();
  const grouping = outline ?? arrange;
  return useMemo(() => (grouping ? commandGroupsOf(grouping) : undefined), [grouping]);
};
