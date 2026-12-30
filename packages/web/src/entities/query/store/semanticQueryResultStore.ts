import { create } from "zustand";

import {
  queryResultRegistry,
  registerProducerResult,
} from "@/entities/query/lib/queryResultRegistryStore";
import {
  readSemanticQueryParams,
  type SemanticQueryProjectStatus,
  type SemanticQueryResultEntry,
  type SemanticQueryResultRow,
 SemanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";

/**
 * A sink's result entry. A sink that searches by text is scored under `semantic:sink:<id>`; one that
 * stands on a note (Similar, Group by meaning) is scored under its own id.
 */
export const sinkResultEntry = (
  entries: Record<string, SemanticQueryResultEntry>,
  sinkId: string,
): SemanticQueryResultEntry | undefined => entries[`semantic:sink:${sinkId}`] ?? entries[sinkId];

/**
 * The honest run-state of a sink's scoring, shown on its row chip/editor instead of an
 * ambiguous bare `✓ 0n`: `scored` (genuine count), `stale` (fetch failed or host cooling
 * down, serving cached scores), or `unavailable` (failed with nothing cached to fall back on).
 */
export type SinkResultDisplay =
  | { kind: "scored"; count: number }
  | { kind: "stale"; count: number; since?: number }
  | { kind: "unavailable"; retryAtTs?: number }
  /** No source could score yet: its meaning is still being made (the vault's notes are being read). */
  | { kind: "waiting" };

/** In-scene rows that clear the sink's threshold — the "count" the chip shows. */
const activeRowCount = (entry: SemanticQueryResultEntry): number =>
  entry.rows.filter((row) => row.inScene && row.passesThreshold).length;

/**
 * Derives a sink's tri-state display from its result entry plus the live vector-host cooldown.
 * Anchor sinks score locally, so a cooldown alone never invalidates them.
 */
export const deriveSinkResultDisplay = (
  entry: SemanticQueryResultEntry | undefined,
  cooldown: { untilTs: number } | null,
  now: number = Date.now()
): SinkResultDisplay | null => {
  if (!entry) return null;
  const isAnchor = Boolean(readSemanticQueryParams(entry.descriptor)?.anchorNodeId);
  const hasError = entry.statuses.some((status) => status.status === "error");
  // Non-anchor (text) sinks depend on the vector host; an active host cooldown
  // means their scores can't be trusted/refreshed even without an error status.
  const coolingUntil =
    !isAnchor && cooldown !== null && cooldown.untilTs > now ? cooldown.untilTs : null;
  const count = activeRowCount(entry);

  if (hasError || coolingUntil !== null) {
    if (count > 0) {
      return entry.updatedAt !== undefined
        ? { kind: "stale", count, since: entry.updatedAt }
        : { kind: "stale", count };
    }
    return coolingUntil !== null
      ? { kind: "unavailable", retryAtTs: coolingUntil }
      : { kind: "unavailable" };
  }
  // Nothing scored, and a source's meaning is on its way: not "scored, nothing matched".
  if (count === 0 && entry.statuses.some((status) => status.status === "waiting")) {
    return { kind: "waiting" };
  }
  return { kind: "scored", count };
};

/**
 * The canonical registry result id an entry's node-set registers under. A sink descriptor
 * collapses onto its NamedQuery's result id, the id every `@handle`/`byQueryResult` reference
 * resolves to; non-sink semantic descriptors keep their own descriptor id.
 */
const registryResultId = (descriptor: SemanticQueryDescriptor): string => {
  const sinkId = descriptor.params.sinkId;
  return typeof sinkId === "string" && sinkId.length > 0
    ? semanticSinkQueryResultId(sinkId)
    : descriptor.id;
};

interface SemanticQueryResultStoreState {
  entries: Record<string, SemanticQueryResultEntry>;
  upsertDescriptor: (descriptor: SemanticQueryDescriptor, enabled?: boolean) => void;
  setEnabled: (id: string, enabled: boolean) => void;
  setThreshold: (id: string, threshold01: number) => void;
  setRows: (
    id: string,
    rows: SemanticQueryResultRow[],
    statuses: SemanticQueryProjectStatus[]
  ) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const syncRegistry = (entry: SemanticQueryResultEntry) => {
  const resultId = registryResultId(entry.descriptor);
  if (entry.enabled === false) {
    queryResultRegistry.remove(resultId);
    return;
  }
  const passesNodeIds = new Set(
    entry.rows.filter((r) => r.passesThreshold).map((r) => r.nodeId)
  );
  const scoreByNodeId = new Map(entry.rows.map((r) => [r.nodeId, r.score]));
  registerProducerResult(
    {
      kind: "generator",
      resultId,
      sourceId: "", // resolved globally or mult-source
      nodeIds: passesNodeIds,
      scoreByNodeId,
    },
    { producerKind: "sink" }
  );
};

export const useSemanticQueryResultStore = create<SemanticQueryResultStoreState>(
  (set) => ({
    entries: {},
    upsertDescriptor: (descriptor, enabled) =>
      set((state) => {
        const current = state.entries[descriptor.id];
        if (
          current &&
          current.enabled === enabled &&
          current.descriptor.source === descriptor.source &&
          JSON.stringify(current.descriptor.params) ===
            JSON.stringify(descriptor.params)
        ) {
          return state;
        }
        const next: SemanticQueryResultEntry = {
          descriptor,
          enabled: enabled ?? current?.enabled,
          rows: current?.rows ?? [],
          statuses: current?.statuses ?? [],
          updatedAt: current?.updatedAt,
        };
        syncRegistry(next);
        return {
          entries: {
            ...state.entries,
            [descriptor.id]: next,
          },
        };
      }),
    setEnabled: (id, enabled) =>
      set((state) => {
        const current = state.entries[id];
        if (!current || current.enabled === enabled) return state;
        const next = { ...current, enabled };
        syncRegistry(next);
        return {
          entries: {
            ...state.entries,
            [id]: next,
          },
        };
      }),
    setThreshold: (id, threshold01) =>
      set((state) => {
        const current = state.entries[id];
        if (!current) return state;
        const nextThreshold = Math.max(0, Math.min(1, threshold01));
        const descriptor = {
          ...current.descriptor,
          params: { ...current.descriptor.params, threshold01: nextThreshold },
        };
        const rows = current.rows.map((row) => ({
          ...row,
          passesThreshold: row.score >= nextThreshold,
        }));
        const next = { ...current, descriptor, rows };
        syncRegistry(next);
        return {
          entries: {
            ...state.entries,
            [id]: next,
          },
        };
      }),
    setRows: (id, rows, statuses) =>
      set((state) => {
        const current = state.entries[id];
        if (!current) return state;
        // A failing refetch that yields no rows must not blank a previously-scored sink to
        // `[]`; keep the cached rows (marked stale via deriveSinkResultDisplay) instead. A
        // genuine 0-match (empty rows, no error) still blanks.
        const hasError = statuses.some((status) => status.status === "error");
        const preserveStale =
          rows.length === 0 && hasError && current.rows.length > 0;
        const next: SemanticQueryResultEntry = preserveStale
          ? { ...current, statuses }
          : { ...current, rows, statuses, updatedAt: Date.now() };
        syncRegistry(next);
        return {
          entries: {
            ...state.entries,
            [id]: next,
          },
        };
      }),
    remove: (id) =>
      set((state) => {
        const entry = state.entries[id];
        if (!entry) return state;
        // Remove the registry record at its canonical id, not the entry key, or
        // deleting a sink leaks its stale scored record.
        queryResultRegistry.remove(registryResultId(entry.descriptor));
        const next = { ...state.entries };
        delete next[id];
        return { entries: next };
      }),
    clear: () => {
      set((state) => {
        for (const entry of Object.values(state.entries)) {
          queryResultRegistry.remove(registryResultId(entry.descriptor));
        }
        return { entries: {} };
      });
    },
  })
);
