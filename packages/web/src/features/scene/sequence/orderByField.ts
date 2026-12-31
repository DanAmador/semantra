import { generateUUID } from "@semantra/core";

import { blockFor, buildOrderedTimeline, hideBelowFor, hideFor, type OrderedTimelineSpec } from "./orderedTimeline";
import { stopPlayback } from "./timelinePlayback";

import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { byKind, type Source } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { compareValues, MAX_ORDER_STEPS, orderFieldKind, readField, timelineThresholds, type OrderFieldKind } from "@/entities/query/model/orderSteps";
import { belowQueryId, hideQueryId, timelineOfHide, type QuerySequence, type SequenceOrder } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { withRecordingFenced } from "@/features/interaction/state/recordingFence";
import { visitBlock } from "@/features/scene/sequence/visitBlock";

/**
 * "Order by <field>" over the Scene, with no planner: a Timeline with one step per value of the
 * field (bucketed past {@link MAX_ORDER_STEPS}), made the way the planner's `timeline` step makes
 * one (`compilePlan`, `buildOrderedTimeline`). The palette's `order by` runs it; the Timeline
 * Panel's and the toolbar Order by control's entry points reuse it.
 */

/** Whether a value is one a step can stand at (what `timelineThresholds` keeps). */
const usable = (value: unknown): boolean =>
  typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && value.trim() !== "");

/**
 * The values of `field` over the Scene's nodes, among those of `kind` when one is given, read the
 * way the hide filter reads them (`readField`), so a step's threshold and its filter meet one value.
 */
const valuesOf = (field: string, kind?: string): unknown[] => {
  const values: unknown[] = [];
  useGraphStore.getState().brain.graph.forEachNode((_id, attrs) => {
    if (kind && attrs.type !== kind) return;
    const value = readField(attrs as unknown as Record<string, unknown>, field);
    if (usable(value)) values.push(value);
  });
  return values;
};

const FIELD_KIND_RANK: Record<OrderFieldKind, number> = { date: 0, number: 1, other: 2 };

/**
 * The fields some node has a value for: dates first, then numbers, then the rest (most distinct
 * values first within each tier). Fields that are ids (a different value on every node, and not a
 * date or number) are left out unless `includeIds` is set (for typed `order by`, which still takes
 * any field). Each field is read the way the filter reads it (`readField`), so `type` counts the
 * nodes' kinds, which is what its steps will compare.
 */
export const orderableFields = (
  kind?: string,
  options?: { includeIds?: boolean },
): { field: string; distinct: number }[] => {
  const { graph } = useGraphStore.getState().brain;
  const names = new Set<string>();
  let nodeCount = 0;
  graph.forEachNode((_id, attrs) => {
    if (kind && attrs.type !== kind) return;
    nodeCount += 1;
    for (const field of Object.keys(attrs.properties ?? {})) names.add(field);
  });
  const offered: { field: string; distinct: number; rank: number }[] = [];
  for (const field of names) {
    const values = valuesOf(field, kind);
    const distinct = new Set(values.map((value) => (typeof value === "string" ? value.trim() : value)));
    if (distinct.size === 0) continue;
    const fieldKind = orderFieldKind(values);
    const isId = fieldKind === "other" && nodeCount > 1 && distinct.size === nodeCount;
    if (isId && !options?.includeIds) continue;
    offered.push({ field, distinct: distinct.size, rank: isId ? 3 : FIELD_KIND_RANK[fieldKind] });
  }
  return offered
    .sort((a, b) => a.rank - b.rank || b.distinct - a.distinct || a.field.localeCompare(b.field))
    .map(({ field, distinct }) => ({ field, distinct }));
};

export type OrderByResult = { ok: true; steps: number } | { ok: false; message: string };

/**
 * Divides the Scene by the steps (R125-4, ticket 128): the live Group by takes the order key first
 * and keeps the keys it had after it (an older order key dropped), over the order's scope, else
 * its own. A Group by that is off groups nothing, so its keys are not kept.
 */
const divideByOrder = (field: string, scope?: Source): void => {
  const live = liveGroupingLine(useNamedQueryStore.getState().queries);
  const on = live && live.enabled !== false ? live.producer : null;
  const kept = on ? on.keys.filter((key) => key.kind !== "order") : [];
  const lineScope = scope ?? on?.scope;
  setLiveGrouping({ keys: [{ kind: "order", field }, ...kept], ...(lineScope ? { scope: lineScope } : {}) });
};

/**
 * Makes the Timeline, makes it the active one and opens the Timeline Panel. A field no node has a
 * value for answers in words and makes nothing.
 *
 * The Timeline keeps its order (`QuerySequence.order`), so {@link refreshOrderedTimelines} works its
 * steps out again when the data changes, and the history records its making (the Sequence and its
 * hide queries), so Undo removes it and Redo brings it back. It also divides the Scene by the steps
 * ({@link divideByOrder}) in the same synchronous run, so that one Undo takes the Group by back too.
 */
export const orderTimelineByField = (field: string, kind?: string): OrderByResult => {
  const thresholds = timelineThresholds(valuesOf(field, kind), MAX_ORDER_STEPS);
  if (thresholds.values.length === 0) {
    return { ok: false, message: `No ${kind ?? "node"} in the Scene has a value for ${field}, so there is nothing to order by.` };
  }
  const title = kind ? `${kind} by ${field}` : `By ${field}`;
  const scope = kind ? byKind(kind) : undefined;
  // The thresholds go in whole, so whatever else they say about the values (date steps, ticket 121) rides along.
  buildOrderedTimeline({ id: `order-by:${generateUUID()}`, title, orderBy: field, ...thresholds, ...(scope ? { scope } : {}) });
  divideByOrder(field, scope);
  return { ok: true, steps: thresholds.values.length };
};

/** The value a step stands at: what its hide query compares against. */
const stepValue = (query: NamedQuery | undefined): string | undefined => {
  const effector = query?.producer.kind === "pipeline" ? query.producer.effectors[0] : undefined;
  return effector?.kind === "filter" ? effector.value : undefined;
};

const kindOf = (scope?: Source): string | undefined => (scope?.kind === "byKind" ? scope.nodeKind : undefined);

/**
 * Works the steps of an ordered Timeline out again from the Scene's nodes, in place: step k keeps
 * its hide queries (id, handle, on or off; One step mode adds a second, below) and takes the new value, steps past the old count are added
 * (off) and steps past the new count go. Nothing is written when the steps are the same, which is
 * what keeps this from feeding on the hides it makes itself. The current step is kept by its value
 * (the nearest step at or above it when that value is gone) and the Scene is brought to it.
 */
const refreshOne = (sequence: QuerySequence): void => {
  const { order } = sequence;
  if (!order) return;
  const thresholds = timelineThresholds(valuesOf(order.orderBy, kindOf(order.scope)), MAX_ORDER_STEPS);
  // Nothing to order by (the Scene is mid-reload): leave the steps as they were.
  if (thresholds.values.length === 0) return;
  const spec: OrderedTimelineSpec = { id: sequence.id, title: sequence.title, ...order, ...thresholds };
  const slice = order.mode === "slice";
  const named = useNamedQueryStore.getState();
  const find = (id: string) => named.queries.find((query) => query.id === id);
  const old = sequence.blocks.map((_, index) => find(hideQueryId(sequence.id, index)));
  const oldBelow = sequence.blocks.map((_, index) => find(belowQueryId(sequence.id, index)));
  const oldValues = old.map(stepValue);
  const count = thresholds.values.length;
  // A step is the same when its value, its label and what it enables (its own hides, nothing else) are.
  const enablesOwnHides = (index: number): boolean => {
    const enables = sequence.blocks[index]?.enables ?? [];
    const own = slice && index > 0 ? [old[index]?.handle, oldBelow[index]?.handle] : [old[index]?.handle];
    return enables.length === own.length && enables.every((handle, at) => handle === own[at]);
  };
  const same =
    oldValues.length === count &&
    thresholds.values.every((value, index) => value === oldValues[index] && sequence.blocks[index]?.label === blockFor(spec, value, index, "").label && enablesOwnHides(index)) &&
    oldBelow.every((query, index) => Boolean(query) === (slice && index > 0));
  if (same) return;

  const taken = new Set(named.queries.map((query) => query.handle));
  const base = slugifyHandle(spec.title) || "timeline";
  const handleFor = (existing: NamedQuery | undefined, name: string) => {
    if (existing) return existing.handle;
    const handle = uniqueHandle(name, taken);
    taken.add(handle);
    return handle;
  };
  const handles = thresholds.values.map((_, index) => handleFor(old[index], `${base}-${index + 1}`));
  // One step mode: every step past the first also hides what the step before it showed.
  const belowHandles = thresholds.values.map((_, index) => (slice && index > 0 ? handleFor(oldBelow[index], `${base}-${index + 1}-below`) : undefined));
  thresholds.values.forEach((value, index) => {
    const enabled = old[index]?.enabled ?? false;
    named.upsert(hideFor(spec, value, index, handles[index], enabled));
    if (belowHandles[index]) named.upsert(hideBelowFor(spec, index, belowHandles[index], enabled));
  });
  for (const query of old.slice(count)) if (query) named.removeByHandle(query.handle);
  oldBelow.forEach((query, index) => {
    if (query && !belowHandles[index]) named.removeByHandle(query.handle);
  });

  const blocks = thresholds.values.map((value, index) => blockFor(spec, value, index, handles[index], belowHandles[index]));
  const state = useSequenceStore.getState();
  const current = state.activeSequenceId === sequence.id ? state.currentBlockIndex : null;
  const next = { ...sequence, blocks };
  state.replaceSequence(sequence.id, next);
  if (current === null) return;
  const kept = oldValues[current];
  const found = kept === undefined ? -1 : thresholds.values.findIndex((value) => compareValues(value, kept) >= 0);
  void visitBlock(next, found === -1 ? count - 1 : found);
};

/**
 * Switches an ordered Timeline between Grow (a step shows everything up to its value) and One step
 * (a step shows only the nodes inside it), in place: the order takes the mode and the steps' hide
 * queries are rewritten (One step adds the hide below each step; Grow removes them). The current
 * step stays. Not fenced, so it is one step in the history, and Undo and Redo bring the mode, the
 * steps and their hides back together.
 */
export const setOrderMode = (sequenceId: string, mode: NonNullable<SequenceOrder["mode"]>): void => {
  const sequence = useSequenceStore.getState().sequences.find((candidate) => candidate.id === sequenceId);
  if (!sequence?.order || (sequence.order.mode ?? "grow") === mode) return;
  const { mode: _was, ...rest } = sequence.order;
  useSequenceStore.getState().setSequenceOrder(sequenceId, mode === "slice" ? { ...rest, mode } : rest);
  refreshOne(useSequenceStore.getState().sequences.find((candidate) => candidate.id === sequenceId)!);
};

/**
 * Turns ordering off in one undo step: stops playback, removes every ordered Timeline and its hide
 * queries, and takes the order key off the live Group by while keeping whatever grouping keys were
 * there before it (or removing the live Group by when it held only the order). Every one, because
 * each pick of a field makes a Timeline, and the store makes a remaining one active when the active
 * one goes. A Timeline with no order (captured or edited by hand) stays.
 */
export const stopOrdering = (): boolean => {
  const { sequences, activeSequenceId } = useSequenceStore.getState();
  const ordered = sequences.filter((sequence) => sequence.order);
  if (!ordered.some((sequence) => sequence.id === activeSequenceId)) return false;
  stopPlayback();
  const orderedIds = new Set(ordered.map((sequence) => sequence.id));
  const named = useNamedQueryStore.getState();
  for (const query of named.queries) {
    if (orderedIds.has(timelineOfHide(query.id) ?? "")) named.removeByHandle(query.handle);
  }
  const live = liveGroupingLine(useNamedQueryStore.getState().queries);
  if (live && live.producer.keys.some((key) => key.kind === "order")) {
    const kept = live.producer.keys.filter((key) => key.kind !== "order");
    if (kept.length > 0 && live.enabled !== false) {
      // A scope an order gave the line goes with it; an earlier order's is passed on to the next.
      const lineScope = live.producer.scope;
      const fromOrder = ordered.some(({ order }) => order?.scope && JSON.stringify(order.scope) === JSON.stringify(lineScope));
      setLiveGrouping({ keys: kept, ...(lineScope && !fromOrder ? { scope: lineScope } : {}) });
    } else if (kept.length === 0) {
      useNamedQueryStore.getState().removeByHandle(live.handle);
    }
  }
  // The active one last, so no other order is active on the way.
  for (const id of orderedIds) if (id !== activeSequenceId) useSequenceStore.getState().replaceSequence(id, null);
  useSequenceStore.getState().replaceSequence(activeSequenceId!, null);
  return true;
};

/**
 * Every ordered Timeline's steps, worked out again from the Scene's nodes. Not a step in the
 * history: the person did not do it.
 */
export const refreshOrderedTimelines = (): void => {
  withRecordingFenced(() => {
    for (const sequence of useSequenceStore.getState().sequences) refreshOne(sequence);
  });
};
