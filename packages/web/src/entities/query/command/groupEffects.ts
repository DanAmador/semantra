import { isGroupFolded, openFoldedMembers } from "./groupFold";
import type { GroupingCommand, GroupMembersEffect } from "./queryCommand";

import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { inGroup } from "@/entities/query/model/derivedQuery";
import { GROUP_EFFECT_PREFIX, isLiveGrouping, newGroupingId } from "@/entities/query/model/groupingIds";
import {
  frozenCopyFor,
  liveGroupingLine,
  mintFrozenCopy,
  withoutUnreferencedCopies,
  type GroupingQuery,
} from "@/entities/query/model/liveGrouping";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

/**
 * What a Group's own Tools do to it (#122 Q2, #124): hide it and highlight it. One Group, one
 * Query, whichever surface asks: the Group menu (a right-click in its territory), the legend's
 * eye and the palette (`hide <group>`, `highlight <group>`) all build their command with
 * {@link groupHideCommand} or {@link groupHighlightCommand}, so the same Group gives the same
 * Query (CONTEXT.md, Tool).
 *
 * One rule for every Group, structural or category (scene-chrome R16): hiding it hides its
 * members, and highlighting it highlights them. The effect is a user query whose Source is
 * `inGroup(<line>, <group>)`, so its members stay the Group's own, whatever the data does (CR4).
 * It does not read the live Group by: it reads a frozen copy of it, so the Group it names keeps
 * meaning what it meant when the Group by moves on. The copy is minted with the first effect,
 * in the same store write, reused by the next, and goes with its last (`withoutUnreferencedCopies`,
 * in the write that removes that effect).
 *
 * Each effect is one query per Group, under a stable id, so a surface can find it again, and its
 * `parentId` is the copy: removing the copy removes the queries made from it. A kept line from
 * an older Workspace is acted on directly, with no new copy.
 */

/**
 * How each effect's query reads. A hide is a selection-role layer like the `H` key's (Scene Queries
 * lists a user hide all the same); a highlight is an ordinary user query, so Scene Queries lists it
 * and the user can switch or remove it there.
 */
const GROUP_EFFECT_COPY: Record<GroupMembersEffect, { label: string; handle: string; role?: NamedQuery["role"] }> = {
  hide: { label: "Hidden", handle: "hidden", role: "selection" },
  highlight: { label: "Highlighted", handle: "highlighted" },
};

/** Named constructor (AGENTS.md rule 10): the query one effect makes for one Group of one Grouping line. */
export const groupEffectQueryId = (
  effect: GroupMembersEffect,
  groupingQueryId: string,
  groupId: string
): string => `${GROUP_EFFECT_PREFIX[effect]}${groupingQueryId}:${groupId}`;

/** The hide query for one Group of one Grouping line. */
export const groupHideQueryId = (groupingQueryId: string, groupId: string): string =>
  groupEffectQueryId("hide", groupingQueryId, groupId);

export const isGroupHideQuery = (query: Pick<NamedQuery, "id">): boolean =>
  query.id.startsWith(GROUP_EFFECT_PREFIX.hide);

/**
 * The line a Group's effect queries sit under: for the live Group by, its frozen copy (absent
 * until an effect makes one); for any other id, that line itself (an older Workspace's kept line).
 */
const effectLineId = (queries: readonly NamedQuery[], groupingQueryId: string): string | undefined => {
  if (!isLiveGrouping({ id: groupingQueryId })) return groupingQueryId;
  const live = liveGroupingLine(queries);
  return live ? frozenCopyFor(queries, live)?.id : undefined;
};

/** Whether the effect's query for the Group exists and is on. */
const isGroupEffectOn = (
  queries: readonly NamedQuery[],
  effect: GroupMembersEffect,
  groupingQueryId: string,
  groupId: string
): boolean => {
  const lineId = effectLineId(queries, groupingQueryId);
  if (lineId === undefined) return false;
  const id = groupEffectQueryId(effect, lineId, groupId);
  return queries.some((query) => query.id === id && query.enabled !== false);
};

/**
 * Whether the Group's members are hidden right now: its hide query exists and is on. For the live
 * Group by that is the hide on its frozen copy.
 */
export const isGroupHidden = (
  queries: readonly NamedQuery[],
  groupingQueryId: string,
  groupId: string
): boolean => isGroupEffectOn(queries, "hide", groupingQueryId, groupId);

export interface HideableGroup {
  id: string;
  name: string;
}

/** One Group's turn of an effect: on writes its query, off takes it away. */
export interface EffectGroup extends HideableGroup {
  memberIds: Iterable<string>;
  on: boolean;
}

const sameGroup = (query: NamedQuery, lineId: string, groupId: string): boolean =>
  query.producer.kind === "pipeline" &&
  query.producer.source.kind === "inGroup" &&
  query.producer.source.grouping === lineId &&
  query.producer.source.group === groupId;

/**
 * Turns one effect on or off for each Group, in ONE store write (one undo step), and none when
 * nothing would change. On writes the Group's query (`inGroup` over its line), switching back on
 * one the user switched off; a Group with no members is left out. Off removes it.
 *
 * On the live Group by the queries sit under its frozen copy, which is minted in the same write
 * when the first one needs it; when an off leaves a copy nothing references (no query, no Block),
 * it goes in the same write (`withoutUnreferencedCopies`, asked about this copy only). Showing a
 * hidden Group also opens it when its Grouping folds its members (`groupFold.ts`); the fold
 * lives on the id the caller names (the LIVE line for the live Group by), not on the copy.
 */
export const setGroupsMembersEffect = (
  lineId: string,
  groups: readonly EffectGroup[],
  effect: GroupMembersEffect
): void => {
  const store = useNamedQueryStore.getState();
  const { queries } = store;
  const members = groups.map((group) => ({ group, ids: Array.from(new Set(group.memberIds)).sort() }));

  let minted: GroupingQuery | undefined;
  let targetId = effectLineId(queries, lineId);
  if (targetId === undefined && members.some(({ group, ids }) => group.on && ids.length > 0)) {
    const live = liveGroupingLine(queries);
    if (live) {
      minted = mintFrozenCopy(queries, live, newGroupingId);
      targetId = minted.id;
    }
  }

  const upserts: NamedQuery[] = minted ? [minted] : [];
  const removals: string[] = [];
  if (targetId !== undefined) {
    const handles = queryHandleSet(queries);
    if (minted) handles.add(minted.handle);
    const copy = GROUP_EFFECT_COPY[effect];
    for (const { group, ids } of members) {
      const id = groupEffectQueryId(effect, targetId, group.id);
      const existing = queries.find((query) => query.id === id);
      if (!group.on) {
        if (existing) removals.push(id);
        continue;
      }
      if (ids.length === 0) continue;
      if (existing && existing.enabled !== false && sameGroup(existing, targetId, group.id)) continue;
      const handle = existing?.handle ?? uniqueHandle(`${copy.handle}${slugifyHandle(group.name)}`, handles);
      handles.add(handle);
      upserts.push({
        id,
        handle,
        label: `${copy.label}: ${group.name}`,
        ...(copy.role ? { role: copy.role } : {}),
        origin: "user",
        action: effect,
        target: "nodes",
        enabled: true,
        parentId: targetId,
        producer: { kind: "pipeline", source: inGroup(targetId, group.id), effectors: [] },
      });
    }
    if (removals.length > 0) {
      const gone = new Set([...removals, ...upserts.map((query) => query.id)]);
      const after = [...queries.filter((query) => !gone.has(query.id)), ...upserts];
      const kept = withoutUnreferencedCopies(after, useSequenceStore.getState().sequences, new Set([targetId]));
      if (kept.length < after.length) removals.push(targetId);
    }
  }
  if (upserts.length > 0 || removals.length > 0) store.upsertMany(upserts, removals);

  // Showing a Group also opens it when its Grouping folds its members (`groupFold.ts`).
  if (effect === "hide") {
    const shown = members.filter(({ group }) => !group.on).flatMap(({ ids }) => ids);
    if (shown.length > 0) openFoldedMembers(lineId, shown);
  }
};

/** {@link setGroupsMembersEffect} for one Group. */
export const setGroupMembersEffect = (
  lineId: string,
  group: HideableGroup,
  memberIds: Iterable<string>,
  effect: GroupMembersEffect,
  on: boolean
): void => setGroupsMembersEffect(lineId, [{ ...group, memberIds, on }], effect);

/**
 * A Group as its Tools take it: the Grouping line that sorts it, its id and name there, its
 * members, and whether it is structural. Hiding it hides its members either way (R16);
 * `structural` stays for the territory card, which still passes it. The territory layer's
 * `TerritoryHoverGroup` has this shape.
 */
export interface GroupTarget {
  groupingQueryId: string;
  groupId: string;
  name: string;
  memberIds: readonly string[];
  structural: boolean;
}

type MembersEffectCommand = Extract<GroupingCommand, { kind: "setMembersEffect" }>;

const effectCommand = (group: GroupTarget, effect: GroupMembersEffect, on: boolean): MembersEffectCommand => ({
  family: "grouping",
  kind: "setMembersEffect",
  id: group.groupingQueryId,
  group: { id: group.groupId, name: group.name },
  memberIds: [...group.memberIds],
  effect,
  on,
});

/** Hide the Group's members (`hidden`), or show them again: the same for every Group. */
export const groupHideCommand = (group: GroupTarget, hidden: boolean): MembersEffectCommand =>
  effectCommand(group, "hide", hidden);

/** Highlight the Group's members. */
export const groupHighlightCommand = (group: GroupTarget): MembersEffectCommand => effectCommand(group, "highlight", true);

/** Whether the Group's members are hidden now, by its hide, or folded shut. */
export const isGroupTargetHidden = (queries: readonly NamedQuery[], group: GroupTarget): boolean =>
  isGroupHidden(queries, group.groupingQueryId, group.groupId) ||
  isGroupFolded(queries, group.groupingQueryId, group.memberIds);
