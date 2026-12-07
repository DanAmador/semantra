import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import type { OriginAlignmentForceParams } from "@/features/scene/graph/simulation/forces/originAlignmentForce";
import {
  cancelScheduled,
  now,
  schedule,
  type TimerHandle,
} from "@/shared/lib/deterministicClock";

export type OriginAlignImpulseOptions = Partial<
  Readonly<{
    collapseStrength: number;
    collapsePushStrength: number;
    collapseDurationMs: number;
    releaseStrength: number;
    releasePushStrength: number;
    releaseDurationMs: number;
  }>
>;

interface OriginAlignState {
  forceSpecs: ForceSpec[];
  patchForceSpec: (
    id: string,
    patch: Readonly<{ params?: ForceSpec["params"]; enabled?: boolean }>
  ) => void;
  warmSimulation: (
    reason: string,
    options?: { alphaTarget?: number; alpha?: number }
  ) => void;
  coolSimulation: (reason: string) => void;
}

const DEFAULT_ORIGIN_ALIGN_IMPULSE: Required<{
  collapseStrength: number;
  collapsePushStrength: number;
  collapseDurationMs: number;
  releaseStrength: number;
  releasePushStrength: number;
  releaseDurationMs: number;
}> = {
  collapseStrength: 0.7,
  collapsePushStrength: 0,
  collapseDurationMs: 240,
  releaseStrength: 0.18,
  releasePushStrength: 0.36,
  releaseDurationMs: 360,
};

let originAlignCollapseTimeoutId: TimerHandle | null = null;
let originAlignRestoreTimeoutId: TimerHandle | null = null;

/**
 * The impulse still running, if any: its warm request, and the originAlign
 * pull from before it, which its end restores.
 */
let pendingImpulse: {
  warmReason: string;
  baseParams: OriginAlignmentForceParams;
  wasEnabled: boolean;
  coolSimulation: (reason: string) => void;
} | null = null;

export const runOriginAlignImpulse = (
  state: OriginAlignState,
  options?: OriginAlignImpulseOptions
) => {
  const spec = state.forceSpecs.find((s) => s.id === "originAlign");
  if (!spec) return;

  // A new impulse before the last one is done takes over from it (#109): the
  // last one's timers are cancelled below, so its warm request is cooled here
  // (it used to stay forever, holding the whole Scene hot), and the pull to
  // restore is the one from before it, not its mid-impulse strength.
  const previous = pendingImpulse;
  const baseParams: OriginAlignmentForceParams = previous?.baseParams ?? {
    ...(spec.params as OriginAlignmentForceParams),
  };
  const wasEnabled = previous?.wasEnabled ?? spec.enabled === true;

  const resolvedOptions = {
    ...DEFAULT_ORIGIN_ALIGN_IMPULSE,
    ...(options ?? {}),
  };

  const applyParams = (overrides: Partial<OriginAlignmentForceParams>) => {
    const nextParams = { ...baseParams, ...overrides };
    state.patchForceSpec("originAlign", { params: nextParams });
  };

  if (originAlignCollapseTimeoutId) {
    cancelScheduled(originAlignCollapseTimeoutId);
    originAlignCollapseTimeoutId = null;
  }
  if (originAlignRestoreTimeoutId) {
    cancelScheduled(originAlignRestoreTimeoutId);
    originAlignRestoreTimeoutId = null;
  }

  applyParams({
    strength: resolvedOptions.collapseStrength,
  });

  const warmReason = `originAlign:${now().toString(36)}`;
  state.warmSimulation(warmReason, {
    alphaTarget: Math.max(0.35, resolvedOptions.collapseStrength),
    alpha: 1,
  });
  // Cooled only once this impulse's own request holds the Scene warm.
  if (previous && previous.warmReason !== warmReason) previous.coolSimulation(previous.warmReason);
  pendingImpulse = { warmReason, baseParams, wasEnabled, coolSimulation: state.coolSimulation };

  const finalize = () => {
    pendingImpulse = null;
    state.patchForceSpec("originAlign", { params: baseParams, enabled: wasEnabled });
    state.coolSimulation(warmReason);
  };

  const triggerRelease = () => {
    applyParams({
      strength: resolvedOptions.releaseStrength,
    });

    if (resolvedOptions.releaseDurationMs <= 0) {
      finalize();
      return;
    }

    originAlignRestoreTimeoutId = schedule(() => {
      originAlignRestoreTimeoutId = null;
      finalize();
    }, resolvedOptions.releaseDurationMs);
  };

  if (resolvedOptions.collapseDurationMs <= 0) {
    triggerRelease();
    return;
  }

  originAlignCollapseTimeoutId = schedule(() => {
    originAlignCollapseTimeoutId = null;
    triggerRelease();
  }, resolvedOptions.collapseDurationMs);
};
