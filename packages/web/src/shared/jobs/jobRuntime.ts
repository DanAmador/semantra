import { type LocalJob, type LocalJobResult, useLocalJobStore } from "./useLocalJobStore";

/**
 * Thin, non-React facade over `useLocalJobStore` so producers mint/finish runtime jobs through
 * one choke point instead of poking the store directly, and the `queryId` dedup join key
 * (used by `useActiveJobs`) gets threaded in one place.
 */

/**
 * The connector-owned half of a runtime job: what kind of work it is and how to label it.
 * A connector returns this from `describeRuntimeJob`; `executeRemoteQuery` supplies the
 * environmental half (`sourceId`, `queryId`) and mints the job.
 */
export interface RuntimeJobSpec {
  /** Reuse an existing id (e.g. a `provenanceRunId`) instead of minting one. */
  id?: string;
  kind: LocalJob["type"];
  label: string;
}

export interface StartRuntimeJobInput extends RuntimeJobSpec {
  /** The source the job works for; absent for an app-level job (an import), shown in the Scene's jobs popup. */
  sourceId?: string;
  /** NamedQuery id this job runs for; the dedup join key. */
  queryId?: string;
}

export interface FinishRuntimeJobInput {
  status: "succeeded" | "failed";
  count?: LocalJobResult;
  error?: string;
  /** What the job left out, said beside its outcome; an import with a note stays until it is dismissed. */
  note?: string;
}

export interface RuntimeJobProgress {
  completed: number;
  total: number;
  message?: string;
}

export const jobRuntime = {
  /** Mint a runtime job; returns its stable id. */
  start(input: StartRuntimeJobInput): string {
    return useLocalJobStore.getState().startJob(input);
  },

  /** How far a running job has got; `null` clears it (a new part of the job starts). */
  progress(id: string, progress: RuntimeJobProgress | null): void {
    useLocalJobStore.getState().progressJob(id, progress);
  },

  /** Finish a runtime job as succeeded (with an optional count) or failed. */
  finish(id: string, outcome: FinishRuntimeJobInput): void {
    const store = useLocalJobStore.getState();
    if (outcome.status === "succeeded") {
      store.succeedJob(id, outcome.count, outcome.note);
    } else {
      store.failJob(id, outcome.error ?? "Job failed", outcome.note);
    }
  },

  /** Take a finished job off the list: the dismiss on a failed or noted import, which no grace window clears. */
  dismiss(id: string): void {
    useLocalJobStore.getState().clearJob(id);
  },
};
