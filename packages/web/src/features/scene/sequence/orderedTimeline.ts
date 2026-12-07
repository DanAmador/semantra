import { all, filter, type Source } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { stepLabel } from "@/entities/query/model/orderSteps";
import { belowQueryId, hideQueryId, type QueryBlock, type QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { openPanel } from "@/features/scene/dock/panelCommands";

/**
 * A Timeline over any ordered field (spec "Ordered timeline"): one Block per value of `orderBy`,
 * smallest first, cumulative. Block k enables one hide query, `orderBy > value_k`, over the
 * Timeline's scope, so the Scene shows everything up to value k and grows Block by Block.
 *
 * A Block only switches the queries some Block names (`sequenceUniverse`), so the rest of the
 * Scene stays as the person left it, and a node without the field (a filter reads it as "" or 0)
 * is never hidden. `buildReleaseTimeline` is the same idea specialised to GitHub releases.
 */

export interface OrderedTimelineSpec {
  /** The Timeline's id; its hide queries are `<id>:hide:<k>`, and `<id>:hide:below:<k>` in One step mode. */
  id: string;
  title: string;
  orderBy: string;
  /** The thresholds, from `timelineThresholds` (`orderSteps.ts`). */
  values: readonly string[];
  /** Which nodes the Timeline grows; absent is the whole Scene. */
  scope?: Source;
  /** Whether the values were bucketed: Block labels then read "up to". */
  bucketed?: boolean;
  /** One label per value (dates read like "Mar 2026"); absent, Block labels are built from the value. */
  labels?: readonly string[];
}

export const hideFor = (spec: OrderedTimelineSpec, value: string, index: number, handle: string, enabled: boolean): NamedQuery => ({
  id: hideQueryId(spec.id, index),
  handle,
  label: `${spec.title}: after ${spec.orderBy} ${spec.labels?.[index] ?? value}`,
  origin: "user",
  enabled,
  action: "hide",
  target: "nodes",
  producer: { kind: "pipeline", source: spec.scope ?? all(), effectors: [filter(spec.orderBy, ">", value)] },
});

/**
 * The hide below a step in One step mode: it hides what the step before it already showed
 * (`orderBy <= value_{k-1}`, the same compare as the step's own `>`), so the step shows only its slice.
 */
export const hideBelowFor = (spec: OrderedTimelineSpec, index: number, handle: string, enabled: boolean): NamedQuery => ({
  id: belowQueryId(spec.id, index),
  handle,
  label: `${spec.title}: up to ${spec.orderBy} ${spec.labels?.[index - 1] ?? spec.values[index - 1]}`,
  origin: "user",
  enabled,
  action: "hide",
  target: "nodes",
  producer: { kind: "pipeline", source: spec.scope ?? all(), effectors: [filter(spec.orderBy, "<=", spec.values[index - 1]!)] },
});

export const blockFor = (spec: OrderedTimelineSpec, value: string, index: number, handle: string, belowHandle?: string): QueryBlock => ({
  id: `${spec.id}:${index}`,
  label: stepLabel(spec, value, index),
  enables: belowHandle ? [handle, belowHandle] : [handle],
});

/** The order a Timeline keeps, so its steps follow the data (`QuerySequence.order`). */
const orderOf = (spec: OrderedTimelineSpec) => ({ orderBy: spec.orderBy, ...(spec.scope ? { scope: spec.scope } : {}) });

/**
 * Make the Timeline and its hide queries (all off until a Block is picked) and make it the
 * active Timeline, unpositioned: the Scene stays as it is until the person picks a Block. It opens
 * the Timeline Panel, as a person asked the planner for this Timeline (scene-ux R11).
 */
export const buildOrderedTimeline = (spec: OrderedTimelineSpec): QuerySequence | null => {
  if (spec.values.length === 0) return null;
  const store = useNamedQueryStore.getState();
  const taken = new Set(store.queries.map((query) => query.handle));
  const base = slugifyHandle(spec.title) || "timeline";

  const hides: NamedQuery[] = spec.values.map((value, index) => {
    const handle = uniqueHandle(`${base}-${index + 1}`, taken);
    taken.add(handle);
    return hideFor(spec, value, index, handle, false);
  });
  for (const hide of hides) useNamedQueryStore.getState().upsert(hide);

  const blocks = spec.values.map((value, index) => blockFor(spec, value, index, hides[index]!.handle));
  const sequence: QuerySequence = { id: spec.id, title: spec.title, blocks, order: orderOf(spec) };
  useSequenceStore.getState().addSequence(sequence, { activate: true });
  openPanel("timeline", { unfold: false });
  return sequence;
};
