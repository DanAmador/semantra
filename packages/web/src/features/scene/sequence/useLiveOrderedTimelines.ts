import { useEffect } from "react";
import { toast } from "sonner";

import { refreshOrderedTimelines } from "./orderByField";

import type { EachNodeAttributesUpdatedPayload } from "@/entities/brain/store/graphEventDispatcher";
import { useGraphEvents, type NodeAttributesUpdatedPayload, type StructuralChangePayload } from "@/entities/brain/store/useGraphEvents";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { undo } from "@/features/interaction/state/queryHistoryStore";
import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";

/** An ingest arrives as a burst of structural changes: the steps wait for quiet. */
export const LIVE_TIMELINE_DEBOUNCE_MS = 400;

let pending: TimerHandle | null = null;

/**
 * Only a change that can move a value: a node added, dropped, or the graph cleared. A hide or a
 * collapse (`activeChanged`, `collapsedChanged`) moves none, and stepping the Timeline is exactly
 * its own hides toggling; edges carry no value a step reads.
 */
const VALUE_CHANGES: ReadonlySet<StructuralChangePayload["type"]> = new Set(["nodeAdded", "nodeDropped", "cleared"]);

const onStructuralChange = (payload: StructuralChangePayload): void => {
  if (VALUE_CHANGES.has(payload.type)) scheduleRefresh();
};

/** The node attributes a step can read (`readField`): an edit to one in place can move a value. */
const VALUE_KEYS: ReadonlySet<string> = new Set(["properties", "type", "label", "tags"]);

/** Whether a set of changed attribute names (unknown: null) can hold a value. No array is built per event. */
const touchesValues = (name: string | undefined, data: object | undefined): boolean => {
  if (name !== undefined) return VALUE_KEYS.has(name);
  if (data === undefined) return true;
  for (const key in data) if (VALUE_KEYS.has(key)) return true;
  return false;
};

const onNodeAttributesUpdated = (payload: NodeAttributesUpdatedPayload): void => {
  const name = "name" in payload ? String(payload.name) : undefined;
  const data = "data" in payload ? (payload.data as object) : undefined;
  if (touchesValues(name, data)) scheduleRefresh();
};

const onEachNodeAttributesUpdated = (payload: EachNodeAttributesUpdatedPayload): void => {
  const hinted = payload.hints?.attributes;
  if (!hinted || hinted.some((key) => VALUE_KEYS.has(String(key)))) scheduleRefresh();
};

const scheduleRefresh = (): void => {
  if (!useSequenceStore.getState().sequences.some((sequence) => sequence.order)) return;
  if (pending !== null) cancelScheduled(pending);
  pending = schedule(() => {
    pending = null;
    refreshOrderedTimelines();
  }, LIVE_TIMELINE_DEBOUNCE_MS);
};

/**
 * Mounted once in the scene. An ordered Timeline (one with an `order`) follows the data: its steps
 * are worked out again after a node is added or dropped, or a field a step reads is edited in place
 * (its properties, kind, label or tags), and things settle, which covers a note added and a vault read
 * again (a re-read rewrites the nodes' properties). A Timeline that gains an order (made, or
 * brought back by Undo) is refreshed at once, and one that loses it to a hand edit says so, once.
 */
export const useLiveOrderedTimelines = (): void => {
  useGraphEvents({
    structuralChange: onStructuralChange,
    nodeAttributesUpdated: onNodeAttributesUpdated,
    eachNodeAttributesUpdated: onEachNodeAttributesUpdated,
  });
  useEffect(
    () =>
      useSequenceStore.subscribe((state, prev) => {
        if (state.sequences === prev.sequences) return;
        const orderOf = (sequences: typeof state.sequences, id: string) => sequences.find((sequence) => sequence.id === id)?.order;
        if (state.sequences.some((sequence) => sequence.order && !orderOf(prev.sequences, sequence.id))) queueMicrotask(refreshOrderedTimelines);
        if (state.sequences.some((sequence) => !sequence.order && orderOf(prev.sequences, sequence.id))) {
          toast("This Timeline is manual now. Its steps no longer follow the data.", {
            id: "timeline-manual",
            action: { label: "Undo", onClick: () => void undo() },
          });
        }
      }),
    [],
  );
};
