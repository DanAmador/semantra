import type { WorkerInbound } from "./workerMessages";

export interface SimulationWorkerHandle {
  post: (msg: WorkerInbound, transfer?: Transferable[]) => void;
  terminate: () => void;
}

export const globalWorkerHandleRef: {
  current: SimulationWorkerHandle | null;
} = { current: null };

/** Last alpha reported by the worker; read at rebuild time for alpha continuity. */
export const lastKnownWorkerAlphaRef = { current: 0.08 };
