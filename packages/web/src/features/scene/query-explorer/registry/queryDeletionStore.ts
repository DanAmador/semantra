import { create } from "zustand";

import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";

export interface DeletedQuerySnapshot {
  /** Parent-before-dependent order, preserving the complete deletion closure. */
  entries: Array<{ query: NamedQuery; status?: NamedQueryStatus }>;
  /** Includes embedded compound-child handles, which have no standalone row. */
  statuses: Record<string, NamedQueryStatus | undefined>;
}

interface QueryDeletionState {
  lastDeleted?: DeletedQuerySnapshot;
  remember: (snapshot: DeletedQuerySnapshot) => void;
  clear: () => void;
}

/**
 * RETIRED: nothing in production reads or writes this store any more.
 *
 * Deleting a query is undone with Cmd+Z through the query history (#74,
 * `features/interaction/state/queryHistoryStore.ts`), which records a compound
 * delete as one step with its cached statuses and restores it without fetching.
 * The one-slot restore that used to live beside it (`undoLastQueryDelete`)
 * re-inserted queries behind the history's back, so the two could double-undo;
 * it was removed, and `deleteQueryRow` no longer calls `remember`.
 *
 * Kept only because `QueryList.test.tsx` (another lane's file) still imports it
 * to seed a "no Undo button in the registry" check. Delete this file together
 * with those lines.
 */
export const useQueryDeletionStore = create<QueryDeletionState>((set) => ({
  lastDeleted: undefined,
  remember: (lastDeleted) => set({ lastDeleted }),
  clear: () => set({ lastDeleted: undefined }),
}));
