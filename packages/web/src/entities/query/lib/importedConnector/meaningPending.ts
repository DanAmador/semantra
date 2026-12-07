import { create } from "zustand";

/**
 * The Datasets whose vectors are on the way: a pass is reading their notes (the host's vault, ticket
 * 022). A Dataset in here stores no meaning yet, and a sink that has nothing else to score says it
 * waits for Similar instead of reading as "scored, nothing matched". The connector hands this to the
 * generic sink fan-out as `meaningWatch.pending` (`importedConnector.ts`); whoever runs the pass marks
 * and clears it.
 */
export const useMeaningPendingStore = create<{ pending: ReadonlySet<string> }>(() => ({ pending: new Set() }));

export const markMeaningPending = (datasetId: string): void =>
  useMeaningPendingStore.setState((state) => {
    if (state.pending.has(datasetId)) return state;
    return { pending: new Set(state.pending).add(datasetId) };
  });

export const clearMeaningPending = (datasetId: string): void =>
  useMeaningPendingStore.setState((state) => {
    if (!state.pending.has(datasetId)) return state;
    const next = new Set(state.pending);
    next.delete(datasetId);
    return { pending: next };
  });

export const isMeaningPending = (datasetId: string): boolean => useMeaningPendingStore.getState().pending.has(datasetId);
