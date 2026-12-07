/**
 * The seam between "a query says these nodes are attracted" and the physics
 * pipeline: interactions enqueue tug descriptors here (never into
 * `simulation/state`) so the witness query (systemQueries) and the force
 * overlay derive from the same active set by construction. Layer existence
 * is query-derived; the expiry timer drains simulation-time TTL progress.
 */
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import type { LocalQueryTugDescriptor } from "@/features/scene/graph/simulation/forces/localQueryTugForce";
import {
  cancelScheduled,
  now,
  schedule,
  type TimerHandle,
} from "@/shared/lib/deterministicClock";
import { useSimulationConfigStore } from "@/shared/store";

/** Stable id of the transient query that witnesses active tugs (registered in systemQueries). */
export const SYSTEM_ATTRACT_TUG_QUERY_ID = "system:attract-tug";

export const LOCAL_QUERY_TUG_OVERLAY_ID = "localized-query-tugs";
export const LOCAL_QUERY_TUG_FORCE_ID = "localizedQueryTugs";
export const LOCAL_QUERY_TUG_WARM_REASON = "localized-query-tugs";

const OVERLAY_PRIORITY = 90;
const FORCE_PRIORITY = 130;
const EXPIRY_PADDING_MS = 50;

let activeTugs = new Map<string, LocalQueryTugDescriptor>();
let providerRegistered = false;
let expiryTimer: TimerHandle | null = null;

const activeAt = (when: number) =>
  Array.from(activeTugs.values()).filter((tug) => {
    const durationMs = Math.max(1, tug.durationMs);
    return when - tug.startedAt <= durationMs;
  });

const notifyOverlayChanged = () => {
  useSimulationConfigStore.getState().notifyForceOverlaysChanged();
};

const ensureProviderRegistered = () => {
  if (providerRegistered) return;
  providerRegistered = true;
  useSimulationConfigStore
    .getState()
    .registerForceOverlayProvider(LOCAL_QUERY_TUG_OVERLAY_ID, {
      priority: OVERLAY_PRIORITY,
      origin: "query",
      scope: { kind: "queryResult", queryId: SYSTEM_ATTRACT_TUG_QUERY_ID },
      warm: "keep-alive",
      getContribution: () => {
        const tugs = getActiveLocalizedTugs();
        if (tugs.length === 0) return null;
        return {
          forceSpecs: [
            {
              id: LOCAL_QUERY_TUG_FORCE_ID,
              type: FORCE_TYPES.LOCAL_QUERY_TUGS,
              enabled: true,
              priority: FORCE_PRIORITY,
              params: { tugs },
            },
          ],
        };
      },
    });
};

const scheduleExpiry = () => {
  if (expiryTimer !== null) {
    cancelScheduled(expiryTimer);
    expiryTimer = null;
  }
  const currentTime = now();
  const nextExpiry = Math.min(
    ...Array.from(activeTugs.values()).map(
      (tug) => tug.startedAt + Math.max(1, tug.durationMs),
    ),
  );
  if (!Number.isFinite(nextExpiry)) return;
  expiryTimer = schedule(
    () => {
      expireLocalizedTugs(now());
    },
    Math.max(0, nextExpiry - currentTime + EXPIRY_PADDING_MS),
  );
};

export const getActiveLocalizedTugs = (at = now()): LocalQueryTugDescriptor[] =>
  activeAt(at);

export const expireLocalizedTugs = (at = now()): LocalQueryTugDescriptor[] => {
  const beforeSize = activeTugs.size;
  activeTugs = new Map(activeAt(at).map((tug) => [tug.id, tug]));
  if (activeTugs.size !== beforeSize) {
    notifyOverlayChanged();
  }

  const config = useSimulationConfigStore.getState();
  if (activeTugs.size === 0) {
    if (expiryTimer !== null) {
      cancelScheduled(expiryTimer);
      expiryTimer = null;
    }
    config.setForceOverlayEnabled(LOCAL_QUERY_TUG_OVERLAY_ID, false);
    config.coolSimulation(LOCAL_QUERY_TUG_WARM_REASON);
  } else {
    config.setForceOverlayEnabled(LOCAL_QUERY_TUG_OVERLAY_ID, true);
    scheduleExpiry();
  }
  return getActiveLocalizedTugs(at);
};

export const enqueueLocalizedTug = (
  descriptor: LocalQueryTugDescriptor,
): void => {
  upsertLocalizedTugs([descriptor]);
};

/** Replace matching tug ids atomically so a semantic refinement never duplicates motion. */
export const upsertLocalizedTugs = (
  descriptors: readonly LocalQueryTugDescriptor[],
): void => {
  if (descriptors.length === 0) return;
  ensureProviderRegistered();
  const startedAt = Math.max(
    ...descriptors.map((descriptor) => descriptor.startedAt),
  );
  expireLocalizedTugs(startedAt);
  const next = new Map(activeTugs);
  for (const descriptor of descriptors) next.set(descriptor.id, descriptor);
  activeTugs = next;

  const config = useSimulationConfigStore.getState();
  config.setForceOverlayEnabled(LOCAL_QUERY_TUG_OVERLAY_ID, true);
  // Keep-alive only: the tug force self-powers (alphaScale floor 0.08) and the
  // scheduler stays alive on warm-request existence. Raising global alpha here
  // would re-energize every force in the scene, tugging unrelated nodes.
  config.warmSimulation(LOCAL_QUERY_TUG_WARM_REASON, {
    alpha: 0,
    alphaTarget: 0,
  });
  notifyOverlayChanged();
  scheduleExpiry();
};

export const clearLocalizedTugsForTest = (): void => {
  activeTugs = new Map();
  if (expiryTimer !== null) {
    cancelScheduled(expiryTimer);
    expiryTimer = null;
  }
  const config = useSimulationConfigStore.getState();
  config.setForceOverlayEnabled(LOCAL_QUERY_TUG_OVERLAY_ID, false);
  config.coolSimulation(LOCAL_QUERY_TUG_WARM_REASON);
  notifyOverlayChanged();
};
