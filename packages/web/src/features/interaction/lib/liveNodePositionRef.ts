import type { Vector3Like } from "three";

/**
 * Imperative bridge to the live GPU node positions (`NodeGpuPool.readPosition`).
 * Set once per mount by `useRegisterInteractionHandlers` — the hook that already
 * holds `nodeGpuPoolRef` inside the R3F tree — and read by keyboard-only code
 * (the arrow-walk shortcut, `walkSelection.ts`) that has no React/R3F context of
 * its own to reach that ref through. Mirrors the established imperative-bridge
 * pattern used for the simulation worker handle
 * (`globalWorkerHandleRef`, `features/scene/graph/simulation/worker/workerHandle.ts`).
 */
export const liveNodePositionRef: {
  current: ((nodeId: string) => Vector3Like | null) | null;
} = { current: null };
