export type JobStatus = "running" | "succeeded" | "failed";

export interface JobProgress {
  phase?: string;
  completed?: number;
  total?: number;
  message?: string;
}

export type JobScope =
  | { kind: "source"; sourceId: string }
  | { kind: "workspace"; workspaceId: string };

export interface JobError {
  message: string;
  code?: string;
  retriable?: boolean;
}

/** Minimal subset of the Backend Job API envelope (see `docs/design-proposals/extraction-postprocessing-and-resolution.md`); `dependsOn`, `lease`, `attempt`/`maxAttempts`, and `pending`/`queued`/`cancelled` are omitted until a real backend runner needs them. */
export interface Job<Result = unknown> {
  id: string;
  type: string;
  origin: "local" | "backend";
  scope: JobScope;
  status: JobStatus;
  progress?: JobProgress;
  result?: Result;
  error?: JobError;
  startedAt: number;
  finishedAt?: number;
}
