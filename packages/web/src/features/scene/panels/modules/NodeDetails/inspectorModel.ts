import { compoundResultNodeIds } from "@/entities/query/lib/compoundResultNodeIds";
import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import { isUserQuery, queryRole } from "@/entities/query/model/queryOrigin";

/** Which of the viewer's own queries brought this node in, in query order. */
export interface NodeProvenance {
  from: string | null;
  alsoIn: string[];
}

/**
 * "From <query>, also in <query>": the enabled user content queries whose
 * results hold the node, first one first. System and selection machinery never
 * count (`isUserQuery` AND `queryRole === "structural"`, the same filter the
 * T shortcut uses).
 */
export const nodeProvenance = (
  nodeId: string,
  queries: readonly NamedQuery[],
  status: Record<string, NamedQueryStatus>,
): NodeProvenance => {
  const labels = queries
    .filter(
      (query) => isUserQuery(query) && queryRole(query) === "structural" && query.enabled !== false,
    )
    .filter((query) => compoundResultNodeIds(query, status).includes(nodeId))
    .map((query) => query.label || query.handle);
  return { from: labels[0] ?? null, alsoIn: labels.slice(1) };
};

/** The provenance sentence, or null when no query of the viewer's holds the node. */
export const provenanceSentence = ({ from, alsoIn }: NodeProvenance): string | null => {
  if (!from) return null;
  if (alsoIn.length === 0) return `From ${from}`;
  return `From ${from}, also in ${alsoIn.join(", ")}`;
};

/**
 * The node's group when no Grouping outlines the scene: the scene's community
 * numbering (`features/scene/graph/view/Graph/Territories/sceneGroups.ts`), the
 * name the data gives it (Graphify's `community_name`), else "Group N of M"
 * with N ranked by size (1 = largest) among the M numbered groups. With an
 * Outline Grouping, {@link outlineGroupLabel} names it instead.
 */
export const communityLabel = (
  group: { name: string; ordinal: number | null } | undefined,
  numberedCount: number,
): string | null => {
  if (!group) return null;
  if (group.ordinal === null) return group.name;
  return `${group.name} of ${numberedCount}`;
};

/** The slice of an Outline Grouping result the inspector reads. */
export interface OutlineGroupsInput {
  groups: ReadonlyArray<{ id: string; label: string }>;
  membership: ReadonlyMap<string, readonly string[]>;
}

/**
 * The node's Group in the Outline Grouping (#124): its innermost Group, the one
 * its territory, its hover card and its name on the map show, with the whole
 * path for the tooltip ("src / services / EPUB Bible Import"). Null for a node
 * in no Group.
 */
export const outlineGroupLabel = (
  outline: OutlineGroupsInput,
  nodeId: string,
): { label: string; path: string } | null => {
  const path = outline.membership.get(nodeId);
  if (!path || path.length === 0) return null;
  const labelOf = new Map(outline.groups.map((group) => [group.id, group.label]));
  const labels = path.map((groupId) => labelOf.get(groupId) ?? groupId);
  return { label: labels[labels.length - 1]!, path: labels.join(" / ") };
};

