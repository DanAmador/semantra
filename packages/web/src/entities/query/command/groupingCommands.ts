import { setGroupMembersEffect, setGroupsMembersEffect } from "./groupEffects";
import type { GroupingCommand } from "./queryCommand";
import { printGrouping } from "./text/groupingGrammar";

import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import {
  GROUPING_FLAGS,
  groupingSpecKey,
  normalizeFold,
  paintsNodes,
  sameFold,
  sameGroupColors,
  resolveGroupingFlagHolders,
  type GroupingFlag,
  type GroupingFlagHolders,
  type GroupingFold,
  type GroupingProducer,
  type GroupingSpec,
} from "@/entities/query/model/grouping";
import { newGroupingId } from "@/entities/query/model/groupingIds";
import {
  frozenCopyFor,
  isGroupingQuery,
  liveGroupingLine,
  liveGroupingQuery,
  mintFrozenCopy,
  type GroupingQuery,
} from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { cancelNoteGroupsRequest } from "@/features/scene/query-explorer/noteGroupsRequest";

/**
 * The Grouping line's writes (#123): set the live Group by, and flip a line's Arrange and
 * Outline switches. Each is one synchronous run of store writes, so undo (#74) records it as one
 * step.
 *
 * Switch rules (scene-chrome R21): every Grouping write sets the one live Group by, so there is
 * no second drawn line to switch off. A listed (frozen) Grouping line keeps its own state.
 * Writes that don't come through here (a Block, undo, the plain on/off) are settled on read by
 * `resolveGroupingFlagHolders`: the line switched on most recently wins (the store stamps
 * every enable, `namedQueryStore.ts`), so a plain re-enable hands that line its switches.
 */

export { liveGroupingLine };
export type { GroupingQuery };

/** Every Grouping line, in query order. */
export const groupingQueries = (queries: readonly NamedQuery[]): GroupingQuery[] =>
  queries.filter(isGroupingQuery);

/** The enabled Grouping holding each switch, read from the store (or the given queries). */
export const groupingFlagHolders = (
  queries: readonly NamedQuery[] = useNamedQueryStore.getState().queries
): GroupingFlagHolders<GroupingQuery> =>
  resolveGroupingFlagHolders(groupingQueries(queries), (query) => query.producer);

const withProducer = (query: GroupingQuery, patch: Partial<GroupingProducer>): GroupingQuery => ({
  ...query,
  producer: { ...query.producer, ...patch },
});

/**
 * Sets how the Scene is grouped: the one live Group by takes the spec's keys and scope, is
 * switched on, and arranges and outlines. Its Groups' own colours and Colour nodes stay (CR11),
 * so going back to an earlier key finds them again. Its fold does not: a layer means something
 * else on other keys, so it stays only while the spec does. No write when the spec is the live
 * line's and it is on. Returns the line.
 */
export const setLiveGrouping = (spec: GroupingSpec): GroupingQuery => {
  // Also when it is the grouping the Scene has already, which writes nothing: it was chosen over the one waiting.
  cancelNoteGroupsRequest();
  const store = useNamedQueryStore.getState();
  const live = liveGroupingLine(store.queries);
  if (!live) {
    const line = liveGroupingQuery(spec, queryHandleSet(store.queries));
    store.upsert(line);
    return line;
  }
  const sameSpec = groupingSpecKey(live.producer) === groupingSpecKey(spec);
  const { scope: _previousScope, fold, ...producer } = live.producer;
  const next: GroupingQuery = {
    ...live,
    enabled: true,
    label: printGrouping(spec),
    producer: {
      ...producer,
      keys: spec.keys.map((key) => ({ ...key })),
      ...(spec.scope ? { scope: spec.scope } : {}),
      ...(sameSpec && fold ? { fold } : {}),
      arrange: true,
      outline: true,
    },
  };
  const unchanged =
    live.enabled !== false &&
    sameSpec &&
    live.producer.arrange === true &&
    live.producer.outline === true;
  if (unchanged) return live;
  store.upsert(next);
  return next;
};

/** The copy `copy` with the live line's Group colours and Colour nodes, or `copy` itself when they already match. */
const withLiveLook = (copy: GroupingQuery, live: GroupingQuery): GroupingQuery => {
  const { groupColors, paintNodes } = live.producer;
  if (sameGroupColors(copy.producer, live.producer) && copy.producer.paintNodes === paintNodes) return copy;
  const { groupColors: _groupColors, paintNodes: _paintNodes, ...rest } = copy.producer;
  return {
    ...copy,
    producer: {
      ...rest,
      ...(groupColors ? { groupColors: { ...groupColors } } : {}),
      ...(paintNodes !== undefined ? { paintNodes } : {}),
    },
  };
};

/**
 * The live Group by's frozen copy, for a Block to name (scene-chrome R24): the copy that already
 * holds its spec, else a new one minted with one upsert. A reused copy takes the live line's Group
 * colours and Colour nodes in that same write, so a Block records the colours the Scene shows at
 * Capture or Update block, not the ones it had when the copy was first made. Null when the Group
 * by is off or has never been set, so a Block captured then names none and leaves the Group by
 * alone. Callers that must keep the write out of undo fence it (`captureBlockFromScene`).
 */
export const freezeLiveGrouping = (): GroupingQuery | null => {
  const store = useNamedQueryStore.getState();
  const live = liveGroupingLine(store.queries);
  if (!live || live.enabled === false) return null;
  const existing = frozenCopyFor(store.queries, live);
  const copy = existing ? withLiveLook(existing, live) : mintFrozenCopy(store.queries, live, newGroupingId);
  if (copy === existing) return existing;
  store.upsert(copy);
  // The store stamps the line it writes, so hand back what it holds.
  return useNamedQueryStore.getState().queries.find((query): query is GroupingQuery => query.id === copy.id) ?? copy;
};

/**
 * Visiting a Block that names a frozen copy: the live Group by takes the copy's keys, scope and
 * Colour nodes, and is switched on. Group colours MERGE: the copy's colour wins for every Group it
 * names, and the live line keeps its colours for every other Group, so a visit never wipes the
 * colours the person gave other keys (CR11). Its Arrange and Outline stay as they are (a Block
 * never changes how the Scene draws a Group by, only what it groups by), and the copy is not
 * touched. Creates the live line, arranging and outlining, when the Scene has none yet. No write
 * when the live line already reads the copy, so a re-entry is not an undo step.
 */
export const applyGroupingToLive = (line: GroupingQuery): void => {
  const store = useNamedQueryStore.getState();
  const live = liveGroupingLine(store.queries);
  const { keys, scope, groupColors, paintNodes } = line.producer;
  const spec: GroupingSpec = { keys, ...(scope ? { scope } : {}) };
  if (!live) {
    const created = liveGroupingQuery(spec, queryHandleSet(store.queries));
    store.upsert({
      ...created,
      producer: {
        ...created.producer,
        ...(groupColors ? { groupColors: { ...groupColors } } : {}),
        ...(paintNodes !== undefined ? { paintNodes } : {}),
      },
    });
    return;
  }
  const merged = { ...live.producer.groupColors, ...groupColors };
  const mergedColors = Object.keys(merged).length > 0 ? merged : undefined;
  const sameSpec = groupingSpecKey(live.producer) === groupingSpecKey(spec);
  if (
    live.enabled !== false &&
    sameSpec &&
    sameGroupColors(live.producer, { groupColors: mergedColors }) &&
    live.producer.paintNodes === paintNodes
  ) {
    return;
  }
  const {
    scope: _scope,
    groupColors: _groupColors,
    paintNodes: _paintNodes,
    fold,
    ...rest
  } = live.producer;
  store.upsert({
    ...live,
    enabled: true,
    label: printGrouping(spec),
    producer: {
      ...rest,
      keys: keys.map((key) => ({ ...key })),
      ...(scope ? { scope } : {}),
      // A Block never carries a fold, and a layer means something else on other keys.
      ...(sameSpec && fold ? { fold } : {}),
      ...(mergedColors ? { groupColors: mergedColors } : {}),
      ...(paintNodes !== undefined ? { paintNodes } : {}),
    },
  });
};

/** Flips one switch on a Grouping line, keeping at most one enabled holder per switch. */
export const setGroupingFlag = (id: string, flag: GroupingFlag, on: boolean): void => {
  const store = useNamedQueryStore.getState();
  const groupings = groupingQueries(store.queries);
  const target = groupings.find((query) => query.id === id);
  if (!target) return;

  if (!on) {
    if (target.producer[flag]) store.upsert(withProducer(target, { [flag]: false }));
    return;
  }

  const enabledOthers = groupings.filter((query) => query.id !== id && query.enabled !== false);
  for (const other of enabledOthers) {
    if (other.producer[flag]) store.upsert(withProducer(other, { [flag]: false }));
  }
  const patch: Partial<GroupingProducer> = { [flag]: true };
  for (const kept of GROUPING_FLAGS) {
    if (kept === flag || !target.producer[kept]) continue;
    // A line coming back on keeps its other switch only if nobody enabled holds it.
    if (enabledOthers.some((other) => other.producer[kept])) patch[kept] = false;
  }
  useNamedQueryStore.getState().upsert(withProducer({ ...target, enabled: true }, patch));
};

/**
 * Hides or shows one category Group's territory on a Grouping line (#129, #122 Q2), recorded on
 * the line's `hiddenTerritories` (sorted; the field is dropped when none are left). One store
 * write, and none when nothing changes. Leaves the spec, the switches and the on/off state alone.
 */
export const setGroupTerritoryHidden = (id: string, groupId: string, hidden: boolean): void => {
  const store = useNamedQueryStore.getState();
  const target = groupingQueries(store.queries).find((query) => query.id === id);
  if (!target) return;
  const current = new Set(target.producer.hiddenTerritories ?? []);
  if (current.has(groupId) === hidden) return;
  if (hidden) current.add(groupId);
  else current.delete(groupId);
  const next = [...current].sort();
  const { hiddenTerritories: _previous, ...producer } = target.producer;
  store.upsert({
    ...target,
    producer: next.length > 0 ? { ...producer, hiddenTerritories: next } : producer,
  });
};

const GROUP_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Gives one Group of a Grouping line its own colour, or (`null`) gives it back to the palette
 * (#213), recorded on the line's `groupColors` (the field is dropped when none are left). One
 * store write, so one undo step, and none when nothing changes. Leaves the spec, the switches and
 * the on/off state alone. A colour that is not `#rrggbb` is refused.
 */
export const setGroupColor = (id: string, groupId: string, color: string | null): void => {
  if (color !== null && !GROUP_COLOR.test(color)) return;
  const store = useNamedQueryStore.getState();
  const target = groupingQueries(store.queries).find((query) => query.id === id);
  if (!target) return;
  const next = color?.toLowerCase() ?? null;
  const current = target.producer.groupColors ?? {};
  if ((current[groupId] ?? null) === next) return;
  const colors = { ...current };
  if (next === null) delete colors[groupId];
  else colors[groupId] = next;
  const { groupColors: _previous, ...producer } = target.producer;
  store.upsert({
    ...target,
    producer: Object.keys(colors).length > 0 ? { ...producer, groupColors: colors } : producer,
  });
};

/**
 * Switches a Grouping line's "Colour nodes" on or off (nodes take their Group's colour). One
 * store write, so one undo step, and none when the line already reads that way. Leaves the spec,
 * the switches and the on/off state alone.
 */
export const setPaintNodes = (id: string, on: boolean): void => {
  const store = useNamedQueryStore.getState();
  const target = groupingQueries(store.queries).find((query) => query.id === id);
  if (!target || paintsNodes(target.producer) === on) return;
  store.upsert(withProducer(target, { paintNodes: on }));
};

/**
 * Sets how far a Grouping line folds its Groups into their hubs, recorded on the line's `fold`
 * (normalized; the field is dropped when nothing is folded, so `null` unfolds). One store write,
 * so one undo step, and none when the line already reads that way or is gone. It only stores the
 * fold: membership, the spec, the switches and the on/off state stay as they are.
 */
export const setFold = (id: string, fold: GroupingFold | null): void => {
  const store = useNamedQueryStore.getState();
  const target = groupingQueries(store.queries).find((query) => query.id === id);
  if (!target) return;
  const next = normalizeFold(fold);
  if (sameFold(target.producer.fold, next)) return;
  const { fold: _previous, ...producer } = target.producer;
  store.upsert({ ...target, producer: next ? { ...producer, fold: next } : producer });
};

export const handleGroupingCommand = (cmd: Exclude<GroupingCommand, { kind: "byMeaning" }>): void => {
  switch (cmd.kind) {
    case "add":
      setLiveGrouping(cmd.spec);
      return;
    case "setFlag":
      setGroupingFlag(cmd.id, cmd.flag, cmd.on);
      return;
    case "setTerritoryHidden":
      setGroupTerritoryHidden(cmd.id, cmd.groupId, cmd.hidden);
      return;
    case "setGroupColor":
      setGroupColor(cmd.id, cmd.groupId, cmd.color);
      return;
    case "setPaintNodes":
      setPaintNodes(cmd.id, cmd.on);
      return;
    case "setFold":
      setFold(cmd.id, cmd.fold);
      return;
    case "setMembersEffect":
      setGroupMembersEffect(cmd.id, cmd.group, cmd.memberIds, cmd.effect, cmd.on);
      return;
    case "setGroupsMembersEffect":
      setGroupsMembersEffect(cmd.id, cmd.groups, cmd.effect);
      return;
  }
};
