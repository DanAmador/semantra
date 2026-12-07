import type { GroupingResult } from "../groupings/activeGroupings";
import { bestLinkedId, linkDegrees, type GroupingGroup } from "../groupings/groupingMembership";

import type { FoldHierarchy } from "./foldHierarchy";
import { foldUnitIndex, type FoldSource } from "./foldPlan";


import type { GroupingFold } from "@/entities/query/model/grouping";

/**
 * The territories' copy of a Grouping while a fold climbs Louvain's levels (ticket
 * semantra/supernodes/045). The Scene draws Communities at the top rung only, so the territories
 * are the top Groups. A fold reaches the finer rungs, and the person's picture is "the
 * territories, then the groups inside" (owner, 2026-10-27): each Group the fold shows as a hub is
 * a region of its own, nested inside the Group it came from, and when a Group opens its children
 * are the regions inside it. A folded Group's territory is seeded from all its members, hidden
 * ones included (`seedsTerritory`), so it stays where its members are.
 *
 * Pure. The line's own result is never changed: its Groups, its legend and its hide and colour
 * lists stay the top rung's. Only the territories read this copy.
 */

const noGroups: readonly string[] = [];

/** One string for a fold, so a different fold is a different Grouping to the territories. */
const foldKeyOf = (layer: number, open: ReadonlySet<string>, shut: ReadonlySet<string>): string =>
  `${layer}|${[...open].sort().join(",")}|${[...shut].sort().join(",")}`;

const bySizeThenId = (a: { memberCount: number; id: string }, b: { memberCount: number; id: string }) =>
  b.memberCount - a.memberCount || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * `outline` with each node's path run on through the Groups a fold shows it in: from the top
 * Group the Scene draws down to the node's fold unit, the Group its hub stands for. A node with no
 * fold unit (alone at the folded rungs), a node in "other" and a node in no Group keep their
 * paths. `nameOf` names the Groups added. Returns `outline` itself when the fold adds nothing
 * (nothing folded, or only the top rung, which is already what the Scene draws).
 *
 * The territories hold only so many regions (`maxRegions`; the GPU field's TERRITORY_MAX_GROUPS),
 * and a region past that seeds nothing, hubs and kept members with it. Each fold unit is a region,
 * so at the finest rung of a big graph (thousands of Groups) only the units that fit are drawn,
 * the largest first; a node in a unit left out stays in the Group the Scene draws.
 */
export const foldNestedOutline = (
  outline: GroupingResult,
  hierarchy: FoldHierarchy,
  fold: GroupingFold,
  nameOf: (groupId: string) => string,
  maxRegions = Number.POSITIVE_INFINITY
): GroupingResult => {
  const layer = Math.max(0, Math.floor(fold.layer));
  const open = new Set(fold.open ?? noGroups);
  const shut = new Set(fold.shut ?? noGroups);
  if (hierarchy.rungs === 0 || (layer === 0 && shut.size === 0)) return outline;

  // Each node with a fold unit below its drawn Group, and how many nodes each unit has.
  const candidates: Array<{ nodeId: string; path: readonly string[]; chain: readonly string[]; unit: number }> = [];
  const unitSize = new Map<string, number>();
  for (const [nodeId, path] of outline.membership) {
    const chain = hierarchy.chainOf(nodeId);
    // The node's drawn Group is its top rung's, else it is in "other" or in a Group this does not know.
    if (chain.length < 2 || path[path.length - 1] !== chain[0]) continue;
    const unit = foldUnitIndex(hierarchy, chain, layer, open, shut);
    if (unit < 1) continue;
    candidates.push({ nodeId, path, chain, unit });
    unitSize.set(chain[unit]!, (unitSize.get(chain[unit]!) ?? 0) + 1);
  }
  if (candidates.length === 0) return outline;

  // The regions the Scene draws already, and room for as many units as are left under the cap.
  const drawnRegions = new Set<string>();
  for (const path of outline.membership.values()) drawnRegions.add(path[path.length - 1]!);
  const room = maxRegions - drawnRegions.size;
  if (!(room > 0)) return outline;
  const accepted =
    unitSize.size <= room
      ? null
      : new Set(
          [...unitSize]
            .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
            .slice(0, room)
            .map(([id]) => id)
        );

  const extended = new Map<string, readonly string[]>();
  const added = new Map<string, { parentId: string; level: number; memberCount: number }>();
  for (const { nodeId, path, chain, unit } of candidates) {
    if (accepted && !accepted.has(chain[unit]!)) continue;
    const inside = chain.slice(1, unit + 1);
    extended.set(nodeId, [...path, ...inside]);
    inside.forEach((groupId, at) => {
      const known = added.get(groupId);
      if (known) known.memberCount += 1;
      else added.set(groupId, { parentId: at === 0 ? chain[0]! : inside[at - 1]!, level: path.length + at, memberCount: 1 });
    });
  }

  const groups: GroupingGroup[] = [...outline.groups];
  const byId = new Map(groups.map((group) => [group.id, group]));
  const order = [...added.entries()]
    .map(([id, entry]) => ({ id, ...entry }))
    .sort((a, b) => a.level - b.level || bySizeThenId(a, b));
  for (const entry of order) {
    if (byId.has(entry.id)) continue;
    const parent = byId.get(entry.parentId);
    const group: GroupingGroup = {
      id: entry.id,
      label: nameOf(entry.id),
      level: entry.level,
      parentId: entry.parentId,
      memberCount: entry.memberCount,
      keyIndex: parent?.keyIndex ?? 0,
      character: parent?.character ?? "structural",
      other: false,
    };
    groups.push(group);
    byId.set(group.id, group);
  }
  return {
    ...outline,
    groups,
    membership: new Map([...outline.membership, ...extended]),
    foldKey: foldKeyOf(layer, open, shut),
    foldGroupIds: new Set(added.keys()),
  };
};

const lastNested = new WeakMap<GroupingResult, { hierarchy: FoldHierarchy; key: string; result: GroupingResult }>();

/**
 * {@link foldNestedOutline}, remembered for the last fold of each Grouping result: the same
 * result, hierarchy and fold give back the same object, so the territories (which rebuild when
 * the Grouping they draw is a new object) are not rebuilt for a re-render.
 */
export const foldedOutlineFor = (
  outline: GroupingResult,
  hierarchy: FoldHierarchy,
  fold: GroupingFold,
  nameOf: (groupId: string) => string,
  maxRegions = Number.POSITIVE_INFINITY
): GroupingResult => {
  const key = `${foldKeyOf(Math.max(0, Math.floor(fold.layer)), new Set(fold.open ?? noGroups), new Set(fold.shut ?? noGroups))}|${maxRegions}`;
  const last = lastNested.get(outline);
  if (last && last.hierarchy === hierarchy && last.key === key) return last.result;
  const result = foldNestedOutline(outline, hierarchy, fold, nameOf, maxRegions);
  lastNested.set(outline, { hierarchy, key, result });
  return result;
};

/**
 * What a Group the fold added is called: the name the Scene gives it when it draws it, else
 * "Around" its best-linked member, as the legend names its Communities. The degrees are read
 * from the source graph once, and only when a Group needs a name.
 */
export const groupNamer = (source: FoldSource, hierarchy: FoldHierarchy): ((groupId: string) => string) => {
  const labelOf = new Map(source.nodes.map((node) => [node.id, node.label ?? node.id]));
  let degree: Map<string, number> | null = null;
  return (groupId) => {
    const drawn = hierarchy.labelOf(groupId);
    if (drawn !== null) return drawn;
    const members = hierarchy.groups.get(groupId)?.members ?? noGroups;
    if (members.length === 0) return groupId;
    degree ??= linkDegrees(new Set(labelOf.keys()), source.links);
    const hub = bestLinkedId(members, degree, (id) => labelOf.get(id) ?? id);
    return `Around ${labelOf.get(hub) ?? hub}`;
  };
};
