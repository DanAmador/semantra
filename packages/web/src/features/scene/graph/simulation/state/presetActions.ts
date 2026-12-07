import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  forceSpecsToContribution,
  isDirtyAgainstPreset,
  resolvePresetForceSpecs,
  type SimulationPreset,
  type SimulationPresetId,
} from "@/features/scene/graph/simulation/domain/presets";
import { ensureTreeArrangeGrouping } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import { applyKeptStrengths, usePresetTuningStore } from "@/features/scene/graph/simulation/state/presetTuningStore";
import type {
  SimulationGetState,
  SimulationSetState,
} from "@/features/scene/graph/simulation/state/storeTypes";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { ForceMode } from "@/shared/types/simulation";

/**
 * Requests a whole-graph reframe once the newly-applied preset's layout
 * settles (H3: "switching physics mode doesn't reframe"). Replaces the old
 * fixed ~900ms timer + unconditional `fitCameraToGraph()`, which fired
 * before a layout like radial(600) had actually finished moving nodes (6s
 * later the graph was still bigger than the viewport and the camera hadn't
 * moved again).
 *
 * Reuses the exact frame-when-ready/settle path #57's per-result auto-frame
 * uses (`claimFrameRequest`, `features/scene/camera/resultFraming.ts`):
 * waits for live positions, waits out the simulation settling (bounded),
 * then a short debounce, and drops the request entirely if the user orbits/
 * pans/zooms/drags in the meantime (gesture wins — same `userGestureTracking`
 * generation latch results honor). `claimFrameRequest` also owns a single
 * shared "which frame currently owns the camera" slot, so a second preset
 * switch before the first settles cancels the first and frames only the
 * last preset — no extra bookkeeping needed here for that.
 *
 * Fix round 2: the `frame` action passed to `claimFrameRequest` now calls
 * `fitCameraToGraph()` itself — the EXACT function the Fit button and F key
 * use — instead of dispatching a `cameraFocus` "centroid" intent through
 * `CameraFocusHandler.focusAll` (fix round 1's route). `focusAll` cleared
 * `orbitTarget` to `null` like Fit, but its SPHERE came from
 * `boundingSphereForNodeIds` — the full, outlier-inclusive sphere the C1
 * ruling says must stay full for results/selections — so after a preset
 * like Radial or Draft flung a few nodes, the auto-reframe dollied out to
 * the outliers while a follow-up Fit press snapped in tight: the exact
 * "frame dominated by flung outliers" symptom this task exists to fix,
 * just relocated to the auto-reframe instead of removed. Calling
 * `fitCameraToGraph()` directly makes the two paths share ONE radius
 * computation (`framingScale.ts`'s 95th-percentile robust sphere, `H2`) by
 * construction, so they can no longer diverge.
 *
 * `enableTransition: !prefersReducedMotion()` restores the reduced-motion
 * behavior fix round 1's `CameraFocusHandler` route gave for free —
 * `fitCameraToGraph` has no built-in check of its own (the Fit button and F
 * key always animate), so this call site supplies it explicitly.
 *
 * Both `resultFraming.ts` and `fitCameraToGraph.ts` read `useSimulationStore`
 * directly, and `presetActions.ts` is part of that same store's own
 * creation, so both are imported dynamically (a static edge from either
 * would close a runtime import cycle, WCA-141) — the same reason the old
 * `fitCameraToGraph` call used one.
 *
 * #206: a switch an import makes (`cause: "import"`) asks for no reframe once
 * the person has moved the camera since the last Fit (manual mode only, as
 * for the import's own frame in `arrivalFraming.ts`). They did not press a
 * preset, so the camera they placed is not the layout's to take; a preset
 * they press themselves reframes as before.
 */
const requestPresetReframe = (nodeIds: readonly string[], cause: PresetSwitchCause): void => {
  if (nodeIds.length === 0) return;
  void Promise.all([
    import("@/features/scene/camera/resultFraming"),
    import("@/features/scene/camera/fitCameraToGraph"),
  ]).then(([resultFraming, fit]) => {
    if (
      cause === "import" &&
      useCameraControlsStore.getState().cameraMode === "manual" &&
      fit.personMovedCameraSinceFit()
    ) {
      return;
    }
    resultFraming.claimFrameRequest(nodeIds, () =>
      fit.fitCameraToGraph(undefined, {
        force: true,
        enableTransition: !prefersReducedMotion(),
      })
    );
  });
};

/**
 * Who asked for a preset: the person pressing one, or an import switching the
 * layout to suit the data it brought (`openGrouped.ts`). Only the reframe
 * differs (`requestPresetReframe`).
 */
export type PresetSwitchCause = "person" | "import";

export const createPresetActions = (set: SimulationSetState, get: SimulationGetState) => ({
  setMode: (mode: ForceMode) => {
    get().applyPreset(mode);
  },

  applyPreset: (presetId: SimulationPresetId, cause: PresetSwitchCause = "person") => {
    const preset = get().presetsById[presetId];
    if (!preset) return;

    // Captured before the state write below (fix H3): only an ACTUAL switch
    // away from the currently active preset requests a reframe. `resetConfig`
    // deliberately re-applies the SAME preset id to discard drift in the
    // force params — that must keep resetting forces, just never re-trigger
    // a camera move of its own.
    const isActualSwitch = presetId !== get().activePresetId;

    // Tree mode lays out by the Arrange Grouping (#124). Entering it with none creates one
    // (`group by folder`, else community, else louvain) through the Grouping engine's create
    // command: an ordinary query line, so one undo removes it.
    if (isActualSwitch && preset.layoutMode === "tree") ensureTreeArrangeGrouping();

    // Read current forceSpecs from configStore to preserve stateful params (sinks)
    const configState = useSimulationConfigStore.getState();
    const nextSpecs = applyKeptStrengths(
      presetId,
      resolvePresetForceSpecs(preset, configState.forceSpecs, configState.dimensionality),
    );

    // The layout re-runs: nodes a drag let go of join it again (#109).
    configState.releaseHeldNodes();

    set((_state) => ({
      activePresetId: presetId,
      layoutMode: preset.layoutMode,
    }));

    configState.setForceSpecs(nextSpecs);

    get().runOriginAlignImpulse();

    if (isActualSwitch) {
      requestPresetReframe([...get().nodeLookup.keys()], cause);
    }
  },

  upsertPreset: (preset: SimulationPreset) => {
    set((state) => {
      const isNew = state.presetsById[preset.id] == null;
      const nextPresetsById = { ...state.presetsById, [preset.id]: preset };
      const nextPresetIds = isNew ? [...state.presetIds, preset.id] : state.presetIds;
      return { presetsById: nextPresetsById, presetIds: nextPresetIds };
    });
  },

  saveCurrentAsPreset: (input: Readonly<{
    id?: SimulationPresetId;
    label: string;
    description?: string;
    iconKey?: SimulationPreset["iconKey"];
    layoutMode?: ForceMode;
    activate?: boolean;
  }>) => {
    const state = get();
    const baseId = String(input.id ?? "").trim();
    const label = String(input.label ?? "").trim();
    const id =
      baseId.length > 0
        ? baseId
        : `preset:${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "")}:${Date.now()}`;

    const currentSpecs = useSimulationConfigStore.getState().forceSpecs;
    const contribution = forceSpecsToContribution(currentSpecs);

    const preset: SimulationPreset = {
      id,
      label: label.length > 0 ? label : id,
      description: input.description,
      iconKey: input.iconKey ?? "custom",
      layoutMode: input.layoutMode ?? state.layoutMode,
      contribution,
    };

    state.upsertPreset(preset);
    if (input.activate) state.applyPreset(id);

    return id;
  },

  deletePreset: (presetId: SimulationPresetId) => {
    const builtIn = new Set(BUILT_IN_PRESETS.map((p) => p.id));
    if (builtIn.has(presetId)) return;

    set((state) => {
      if (state.presetsById[presetId] == null) return state;

      const { [presetId]: _removed, ...nextPresetsById } = state.presetsById;
      const nextPresetIds = state.presetIds.filter((id) => id !== presetId);

      if (state.activePresetId === presetId) {
        const fallback = DEFAULT_SIMULATION_PRESET_ID;
        const fallbackPreset = nextPresetsById[fallback] ?? BUILT_IN_PRESETS[0];
        const nextActiveId = fallbackPreset?.id ?? DEFAULT_SIMULATION_PRESET_ID;
        const delCfg = useSimulationConfigStore.getState();
        const nextSpecs = applyKeptStrengths(
          fallbackPreset.id,
          resolvePresetForceSpecs(fallbackPreset, delCfg.forceSpecs, delCfg.dimensionality),
        );
        useSimulationConfigStore.getState().setForceSpecs(nextSpecs);
        return {
          presetsById: nextPresetsById,
          presetIds: nextPresetIds,
          activePresetId: nextActiveId,
          layoutMode: fallbackPreset.layoutMode,
        };
      }

      return { presetsById: nextPresetsById, presetIds: nextPresetIds };
    });
  },

  getIsDirty: () => {
    const state = get();
    const preset = state.presetsById[state.activePresetId];
    if (!preset) return false;
    const currentSpecs = useSimulationConfigStore.getState().forceSpecs;
    return isDirtyAgainstPreset(currentSpecs, preset);
  },

  resetConfig: () => {
    usePresetTuningStore.getState().resetPreset(get().activePresetId);
    get().applyPreset(get().activePresetId);
  },
});
