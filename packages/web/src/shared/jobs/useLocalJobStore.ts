import type { Job } from "@semantra/core/job";
import { create } from "zustand";

import { setTimeout } from "@/shared/lib/timers";


/**
 * `import`: a file, folder, sample or opened file coming in as Datasets (070). Imports are app-level,
 * not a source's: they run under {@link IMPORTS_SOURCE_ID} and show in the Scene's one jobs popup.
 */
export type LocalJobKind = "wikidata:seed" | "wikidata:expand" | "wikidata:path" | "import";

/** The one source id every app-level job (an `import`) runs under, so no source's own jobs list shows it. */
export const IMPORTS_SOURCE_ID = "imports";

export interface LocalJobResult {
  nodesCount?: number;
  linksCount?: number;
  /** How many Datasets an import made. */
  datasetsCount?: number;
}

export type LocalJob = Job<LocalJobResult> & {
  type: LocalJobKind;
  /** What the job is about, worded for people (a file or folder name). */
  label: string;
  /** NamedQuery id this job runs for; the join key `useActiveJobs` uses to dedup against the query-run projection. */
  queryId?: string;
  /** What the job left out or could not keep, which is not a failure (a dropped folder cut at the cap). */
  note?: string;
};

interface StartLocalJobInput {
  id?: string;
  kind: LocalJobKind;
  label: string;
  /** The source the job works for; absent for an app-level job, which runs under {@link IMPORTS_SOURCE_ID}. */
  sourceId?: string;
  queryId?: string;
}

interface LocalJobStoreState {
  jobs: Record<string, LocalJob>;
  startJob: (input: StartLocalJobInput) => string;
  /** How far a running job has got; `null` clears it. */
  progressJob: (id: string, progress: LocalJob["progress"] | null) => void;
  succeedJob: (id: string, result?: LocalJob["result"], note?: string) => void;
  failJob: (id: string, error: string, note?: string) => void;
  clearJob: (id: string) => void;
  clearAll: () => void;
}

const createLocalJobId = (kind: LocalJobKind) =>
  `${kind}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`;

/** Grace window before a terminal (succeeded/failed) job auto-clears so the user sees the outcome first. */
export const TERMINAL_JOB_TTL_MS = 8_000;

/** An import that failed or left something out stays until it is dismissed: the person has to see it. */
const staysUntilDismissed = (job: LocalJob): boolean =>
  job.type === "import" && (job.status === "failed" || job.note !== undefined);

/** Clears a job after its grace window, but only if it's still the same terminal job (a reused id is left untouched). */
const scheduleTerminalSweep = (
  get: () => LocalJobStoreState,
  id: string,
  finishedAt: number
): void => {
  const finished = get().jobs[id];
  if (finished && staysUntilDismissed(finished)) return;
  setTimeout(() => {
    const job = get().jobs[id];
    if (job && job.finishedAt === finishedAt && job.status !== "running") {
      get().clearJob(id);
    }
  }, TERMINAL_JOB_TTL_MS);
};

export const useLocalJobStore = create<LocalJobStoreState>((set, get) => ({
  jobs: {},

  startJob: (input) => {
    const id = input.id ?? createLocalJobId(input.kind);
    const job: LocalJob = {
      id,
      type: input.kind,
      label: input.label,
      origin: "local",
      scope: { kind: "source", sourceId: input.sourceId ?? IMPORTS_SOURCE_ID },
      status: "running",
      startedAt: Date.now(),
      queryId: input.queryId,
    };
    set((state) => ({ jobs: { ...state.jobs, [id]: job } }));
    return id;
  },

  progressJob: (id, progress) => {
    set((state) => {
      const job = state.jobs[id];
      if (!job || job.status !== "running") return state;
      const { progress: _previous, ...rest } = job;
      return { jobs: { ...state.jobs, [id]: progress ? { ...rest, progress } : rest } };
    });
  },

  succeedJob: (id, result, note) => {
    const finishedAt = Date.now();
    let swept = false;
    set((state) => {
      const job = state.jobs[id];
      if (!job) return state;
      swept = true;
      return {
        jobs: {
          ...state.jobs,
          [id]: {
            ...job,
            status: "succeeded",
            finishedAt,
            progress: undefined,
            result,
            note,
          },
        },
      };
    });
    if (swept) scheduleTerminalSweep(get, id, finishedAt);
  },

  failJob: (id, error, note) => {
    const finishedAt = Date.now();
    let swept = false;
    set((state) => {
      const job = state.jobs[id];
      if (!job) return state;
      swept = true;
      return {
        jobs: {
          ...state.jobs,
          [id]: {
            ...job,
            status: "failed",
            finishedAt,
            progress: undefined,
            error: { message: error },
            note,
          },
        },
      };
    });
    if (swept) scheduleTerminalSweep(get, id, finishedAt);
  },

  clearJob: (id) => {
    set((state) => {
      const next = { ...state.jobs };
      delete next[id];
      return { jobs: next };
    });
  },

  clearAll: () => set({ jobs: {} }),
}));
