import { groupingMembershipFor } from "./activeGroupings";
import type { GroupingMembership } from "./groupingMembership";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * A Group's members for the `inGroup` Source (#232): the nodes at any depth under the Group, from
 * the same membership the territories draw (`groupingMembershipFor`). The membership is computed
 * from the Grouping line's saved keys whether the line is on or off. A deleted line, a key that
 * no longer makes the Group, or a Group with no member resolves to nothing, never to the ids it
 * held before.
 */

export type GroupLookup =
  | { kind: "found"; members: ReadonlySet<string> }
  | { kind: "line-gone" }
  | { kind: "group-gone" };

const queriesNow = (): readonly NamedQuery[] => useNamedQueryStore.getState().queries;

/** Lines whose membership is being worked out now: a Grouping scoped by its own Group finds nothing. */
const resolving = new Set<string>();

/**
 * The membership of the Grouping line `grouping` on the brain's graph, or null when no Grouping
 * line has that id. The same object comes back while the line's keys, the graph and the
 * algorithm results it read stay the same, so a cache can compare it by reference.
 */
export const groupingLineMembership = (
  brain: GraphologyBrain,
  grouping: string,
  queries: readonly NamedQuery[] = queriesNow(),
): GroupingMembership | null => {
  const line = queries.find((query) => query.id === grouping);
  if (!line || line.producer.kind !== "grouping" || resolving.has(grouping)) return null;
  const spec: GroupingSpec = {
    keys: line.producer.keys,
    ...(line.producer.scope ? { scope: line.producer.scope } : {}),
  };
  resolving.add(grouping);
  try {
    return groupingMembershipFor(brain, spec).membership;
  } finally {
    resolving.delete(grouping);
  }
};

const membersByMembership = new WeakMap<GroupingMembership, Map<string, ReadonlySet<string>>>();

/** Each Group's members, its sub-Groups' included, once per membership. */
const membersOf = (membership: GroupingMembership): Map<string, ReadonlySet<string>> => {
  let members = membersByMembership.get(membership);
  if (!members) {
    const sets = new Map<string, Set<string>>();
    for (const [nodeId, path] of membership.membership) {
      for (const groupId of path) {
        const set = sets.get(groupId);
        if (set) set.add(nodeId);
        else sets.set(groupId, new Set([nodeId]));
      }
    }
    members = sets;
    membersByMembership.set(membership, members);
  }
  return members;
};

/** Group `group` of the Grouping line `grouping`: its members, or why it has none. */
export const lookUpGroup = (
  brain: GraphologyBrain,
  grouping: string,
  group: string,
  queries: readonly NamedQuery[] = queriesNow(),
): GroupLookup => {
  const membership = groupingLineMembership(brain, grouping, queries);
  if (!membership) return { kind: "line-gone" };
  const members = membersOf(membership).get(group);
  return members && members.size > 0 ? { kind: "found", members } : { kind: "group-gone" };
};

/** The node ids of Group `group` of the Grouping line `grouping`; empty when it is gone. */
export const groupMemberIds = (
  brain: GraphologyBrain,
  grouping: string,
  group: string,
  queries: readonly NamedQuery[] = queriesNow(),
): Set<string> => {
  const found = lookUpGroup(brain, grouping, group, queries);
  return found.kind === "found" ? new Set(found.members) : new Set();
};

/** A Group's names from the outermost Group down, joined by `/`, as a path stop names it (#238). */
type NamedGroup = Pick<GroupingMembership["groups"][number], "id" | "label" | "parentId">;

/** Each Group's name path (`src/utils`), by Group id. */
export const groupNamePaths = (groups: readonly NamedGroup[]): Map<string, string> => {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const paths = new Map<string, string>();
  const pathOf = (group: NamedGroup, seen: Set<string>): string => {
    const known = paths.get(group.id);
    if (known !== undefined) return known;
    const parent = group.parentId === null ? undefined : byId.get(group.parentId);
    // A parent that loops back is read as no parent, so a bad membership can't recurse forever.
    const path = parent && !seen.has(parent.id) ? `${pathOf(parent, seen.add(group.id))}/${group.label}` : group.label;
    paths.set(group.id, path);
    return path;
  };
  for (const group of groups) pathOf(group, new Set());
  return paths;
};

const namePathsByMembership = new WeakMap<GroupingMembership, Map<string, string>>();

/** The name path of Group `group` of the Grouping line `grouping`, or undefined when it is gone. */
export const groupNamePath = (
  brain: GraphologyBrain,
  grouping: string,
  group: string,
  queries: readonly NamedQuery[] = queriesNow(),
): string | undefined => {
  const membership = groupingLineMembership(brain, grouping, queries);
  if (!membership) return undefined;
  let paths = namePathsByMembership.get(membership);
  if (!paths) {
    paths = groupNamePaths(membership.groups);
    namePathsByMembership.set(membership, paths);
  }
  return paths.get(group);
};
