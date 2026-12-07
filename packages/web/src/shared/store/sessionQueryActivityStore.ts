import { create } from "zustand";

/**
 * Transient, session-scoped flag: has this browser session run any query yet?
 * `runQueryCommand` (the single dispatcher every authored/edited query passes
 * through, PG1) flips it once and never resets it, so it survives which chrome
 * (palette, Query Explorer, Quick-start rail itself) started the run.
 *
 * Deliberately NOT persisted: WorkspaceDocV1 stores decisions, never status or
 * session-shaped state, and this flag exists purely to gate first-run UI within
 * the current tab's lifetime. Never add this to `serialize`/`hydrate`.
 */
interface SessionQueryActivityState {
  hasRunQuery: boolean;
  /** Mark that a query has run this session. Idempotent. */
  markQueryRun: () => void;
}

export const useSessionQueryActivityStore = create<SessionQueryActivityState>((set) => ({
  hasRunQuery: false,
  markQueryRun: () => set({ hasRunQuery: true }),
}));
