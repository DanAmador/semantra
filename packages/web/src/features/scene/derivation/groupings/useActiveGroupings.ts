import { useSyncExternalStore } from "react";

import { getActiveGroupings, NO_ACTIVE_GROUPINGS, type ActiveGroupings } from "./activeGroupings";
import { groupingAlgorithmRevision, onGroupingAlgorithmReady } from "./groupingAlgorithmResults";
import { groupingQueryLines, hasQueriesKey, queryLinesSignature } from "./groupingQueryLines";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import {
  getGraphEventSubscriptionSpec,
  subscribeGraphEvents,
  type GraphEventsHandlers,
} from "@/entities/brain/store/graphEventDispatcher";
import { groupingFlagHolders } from "@/entities/query/command/groupingCommands";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/**
 * `useActiveGroupings()`: the Groupings the Scene is arranged and outlined by, for React.
 *
 * Render only ever reads the last computed value. The computation is deferred to a timer after
 * the change, so no render pays for it, and it runs only when the graph's topology or a
 * switch-holding Grouping line changes, or an algorithm's result lands from the grouping Worker
 * (#126): an unrelated query write or a paint (hover, dim, selection) schedules nothing that
 * recomputes.
 *
 * A holder with a `queries` key also depends on the query lines: which are Groups, their order,
 * their labels and each result's identity (`queryLinesSignature`). That part of the signature is
 * only worked out for such a holder, so a Grouping with no `queries` key never recomputes because
 * a line was switched or a result was worked out again. The result registry has no payload-free
 * "version", so its listener recomputes the signature and schedules only when it changed.
 */

let snapshot: ActiveGroupings = NO_ACTIVE_GROUPINGS;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let teardown: (() => void) | null = null;
let computedFor: { brain: GraphologyBrain; version: number; signature: string; algorithms: number } | null = null;

/**
 * What the active Groupings depend on in the query set: the holders and their specs, and, when a
 * holder has a `queries` key, the query lines it sorts by and their results.
 */
const holderSignature = (brain: GraphologyBrain, queries: readonly NamedQuery[]): string => {
  const holders = groupingFlagHolders(queries);
  const held = [holders.arrange, holders.outline];
  const base = held
    .map((query) =>
      query ? `${query.id}\u0000${query.handle}\u0000${groupingSpecKey(query.producer)}` : ""
    )
    .join("\u0001");
  if (!held.some((query) => query && hasQueriesKey(query.producer))) return base;
  return `${base}\u0002${queryLinesSignature(groupingQueryLines(brain, queries))}`;
};

const recompute = () => {
  timer = null;
  const brain = useGraphStore.getState().brain;
  const queries = useNamedQueryStore.getState().queries;
  const signature = holderSignature(brain, queries);
  const algorithms = groupingAlgorithmRevision();
  if (
    computedFor &&
    computedFor.brain === brain &&
    computedFor.version === brain.topologyVersion &&
    computedFor.signature === signature &&
    computedFor.algorithms === algorithms
  ) {
    return;
  }
  const next = getActiveGroupings(brain, queries);
  // Read after: a result computed here, in this thread, landed during the read.
  computedFor = { brain, version: brain.topologyVersion, signature, algorithms: groupingAlgorithmRevision() };
  if (next === snapshot) return;
  snapshot = next;
  for (const listener of [...listeners]) listener();
};

const schedule = () => {
  if (timer === null) timer = setTimeout(recompute, 0);
};

const TOPOLOGY_HANDLERS: GraphEventsHandlers = {
  nodeAdded: schedule,
  nodeDropped: schedule,
  edgeAdded: schedule,
  edgeDropped: schedule,
  cleared: schedule,
  // A property edit bumps the topology version; a paint doesn't, and `recompute` skips it.
  nodeAttributesUpdated: schedule,
  eachNodeAttributesUpdated: schedule,
};

const watchGraph = (brain: GraphologyBrain): (() => void) =>
  subscribeGraphEvents(brain, {
    ...getGraphEventSubscriptionSpec(TOPOLOGY_HANDLERS),
    getHandlers: () => TOPOLOGY_HANDLERS,
  });

const attach = (): (() => void) => {
  let brain = useGraphStore.getState().brain;
  let unwatchGraph = watchGraph(brain);
  let signature = holderSignature(brain, useNamedQueryStore.getState().queries);
  const offQueries = useNamedQueryStore.subscribe((state, previous) => {
    if (state.queries === previous.queries) return;
    const next = holderSignature(brain, state.queries);
    if (next === signature) return;
    signature = next;
    schedule();
  });
  // A result worked out (or cleared) changes what a `queries` Grouping holds, with no query write.
  const offResults = queryResultRegistry.subscribe(() => {
    const next = holderSignature(brain, useNamedQueryStore.getState().queries);
    if (next === signature) return;
    signature = next;
    schedule();
  });
  const offBrain = useGraphStore.subscribe((state) => {
    if (state.brain === brain) return;
    unwatchGraph();
    brain = state.brain;
    unwatchGraph = watchGraph(brain);
    schedule();
  });
  // An algorithm's result landed off the main thread: the Groups waiting for it can be drawn.
  const offAlgorithms = onGroupingAlgorithmReady(schedule);
  return () => {
    offQueries();
    offResults();
    offBrain();
    offAlgorithms();
    unwatchGraph();
  };
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  if (listeners.size === 1) teardown = attach();
  schedule();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    teardown?.();
    teardown = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    // Nobody is watching, so the value can go stale: the next subscriber starts empty and
    // gets a fresh one on the next tick rather than a stale one on its first render.
    snapshot = NO_ACTIVE_GROUPINGS;
    computedFor = null;
  };
};

const getSnapshot = (): ActiveGroupings => snapshot;

export const useActiveGroupings = (): ActiveGroupings =>
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
