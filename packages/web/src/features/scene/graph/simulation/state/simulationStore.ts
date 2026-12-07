import type { Simulation } from "d3-force-3d";
import { create } from "zustand";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { createOriginResetTransferLayout } from "@/features/scene/graph/simulation/buffers/projectionBufferAdapter";
import type { SimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  type SimulationPreset,
  type SimulationPresetId,
  resolvePresetForceSpecs,
} from "@/features/scene/graph/simulation/domain/presets";
import { createLifecycleActions } from "@/features/scene/graph/simulation/state/lifecycleActions";
import {
  runOriginAlignImpulse,
  type OriginAlignImpulseOptions,
} from "@/features/scene/graph/simulation/state/originAlignImpulse";
import { createPresetActions, type PresetSwitchCause } from "@/features/scene/graph/simulation/state/presetActions";
import { applyKeptStrengths } from "@/features/scene/graph/simulation/state/presetTuningStore";
import { forgetAllRememberedPositions } from "@/features/scene/graph/simulation/state/scenePositionMemory";
import {
  DEFAULT_WARM_REQUEST,
  getSimulationBaselineAlphaTarget,
  resolveWarmPulse,
} from "@/features/scene/graph/simulation/state/simulationWarmState";
import {
  createSimulationRevisionVector,
  createSimulationUpdateEnvelope,
} from "@/features/scene/graph/simulation/worker/simulationUpdateEnvelope";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import { useSimulationConfigStore } from "@/shared/store";
import type {
  ForceMode,
  SimulationWarmRequest,
} from "@/shared/types/simulation";

// Re-exports for scene-internal backwards compat.
export type { ForceMode } from "@/shared/types/simulation";
export type { ForceSpecPatch } from "@/shared/types/simulation";
export type {
  ForceOverlayContribution,
  ForceOverlayProvider,
  SimulationConstraintContribution,
  SimulationConstraintProvider,
} from "@/shared/types/simulation";
export type { SimulationNode, SimulationLink } from "@/entities/brain/model/graphologyBrain.types";
export type { SimulationWarmRequest } from "@/shared/types/simulation";

// Seed configStore with default preset force specs at module-load time, before any component mounts.
{
  const defaultPreset =
    BUILT_IN_PRESETS.find((p) => p.id === DEFAULT_SIMULATION_PRESET_ID) ?? BUILT_IN_PRESETS[0];
  // A strength kept from the bottom strip (presetTuningStore) rides on the first layout too, so it survives a reload.
  useSimulationConfigStore
    .getState()
    .setForceSpecs(applyKeptStrengths(defaultPreset.id, resolvePresetForceSpecs(defaultPreset, null, 2)));
}

export interface SimulationStoreState {
  /** Global enable/disable for the simulation forces. */
  enabled: boolean;
  /** Registered simulation presets (built-in + user-defined). */
  presetsById: Record<SimulationPresetId, SimulationPreset>;
  /** Stable ordering for the preset picker UI. */
  presetIds: SimulationPresetId[];
  /** Active preset id (drives the mode picker). */
  activePresetId: SimulationPresetId;
  /** Layout mode for runtime heuristics (derived from the active preset). */
  layoutMode: ForceMode;
  /** Last applied force pipeline (debug/visualization). */
  lastAppliedForceSpecs: ForceSpec[];
  /** @deprecated Main-thread d3 adapter handle retained for topology seeding only. Worker buffers own physics. */
  simulation: Simulation<SimulationNode, SimulationLink> | null;
  /** @deprecated Main-thread d3 node lookup retained for lifecycle compatibility only. */
  nodeLookup: Map<string, SimulationNode>;
  /** Increments on every topology rebuild. */
  simulationVersion: number;
  /** Latest typed-buffer topology owned by the simulation pipeline. */
  simulationLayout: SimulationBufferLayout | null;
  /** How much of the topology changed at the last rebuild; null means full heat. */
  structureDelta: { added: number; removed: number; total: number } | null;

  // --- Preset actions ---
  setEnabled: (enabled: boolean) => void;
  setMode: (mode: ForceMode) => void;
  applyPreset: (presetId: SimulationPresetId, cause?: PresetSwitchCause) => void;
  upsertPreset: (preset: SimulationPreset) => void;
  saveCurrentAsPreset: (
    input: Readonly<{
      id?: SimulationPresetId;
      label: string;
      description?: string;
      iconKey?: SimulationPreset["iconKey"];
      layoutMode?: ForceMode;
      activate?: boolean;
    }>
  ) => SimulationPresetId;
  deletePreset: (presetId: SimulationPresetId) => void;
  getIsDirty: () => boolean;
  resetConfig: () => void;

  // --- Debug / gizmo ---
  setLastAppliedForceSpecs: (specs: ForceSpec[]) => void;

  // --- Runtime lifecycle ---
  updateSimulationVersion: () => void;
  /** Direct d3 heat pulse; does NOT update simulationConfigStore warm requests.
   *  Use simulationConfigStore.warmSimulation for interaction-driven warming. */
  pulseSimulation: (reason: string, options?: Partial<SimulationWarmRequest>) => void;
  simulationCreate: (nodes: SimulationNode[], links: SimulationLink[]) => void;
  simulationRestart: () => void;
  simulationStop: () => void;
  simulationPause: () => void;
  simulationResume: () => void;
  resetNodesToOrigin: () => void;
  runOriginAlignImpulse: (options?: OriginAlignImpulseOptions) => void;

}

export const useSimulationStore = create<SimulationStoreState>((set, get) => ({
  enabled: true,
  presetsById: Object.fromEntries(
    BUILT_IN_PRESETS.map((p) => [p.id, p])
  ) as Record<SimulationPresetId, SimulationPreset>,
  presetIds: BUILT_IN_PRESETS.map((p) => p.id),
  activePresetId: DEFAULT_SIMULATION_PRESET_ID,
  layoutMode: "force",
  lastAppliedForceSpecs: [],
  simulation: null,
  nodeLookup: new Map<string, SimulationNode>(),
  simulationVersion: 0,
  simulationLayout: null,
  structureDelta: null,

  setEnabled: (enabled) => {
    set({ enabled });
    const configStore = useSimulationConfigStore.getState();
    if (!enabled) {
      const generation = get().simulationLayout?.generation ?? get().simulationVersion;
      globalWorkerHandleRef.current?.post({ type: "stop", generation });
      configStore.setSimulationInProgress(false);
      configStore.simulationWarmRequests.forEach((_, reason) => {
        configStore.coolSimulation(reason);
      });
      return;
    }
    get().pulseSimulation("simulation:enable", {
      alphaTarget: getSimulationBaselineAlphaTarget(),
      alpha: 0.3,
    });
  },

  ...createPresetActions(set, get),

  setLastAppliedForceSpecs: (specs) => set({ lastAppliedForceSpecs: specs }),

  ...createLifecycleActions(set, get),

  pulseSimulation: (_reason, options) => {
    const alpha = options?.alpha ?? DEFAULT_WARM_REQUEST.alpha;
    const alphaTarget = options?.alphaTarget ?? DEFAULT_WARM_REQUEST.alphaTarget;
    const generation = get().simulationLayout?.generation ?? get().simulationVersion;
    globalWorkerHandleRef.current?.post({ type: "pulse", generation, alpha, alphaTarget });
  },

  resetNodesToOrigin: () => {
    useSimulationConfigStore.getState().releaseHeldNodes();
    const layout = get().simulationLayout;
    if (layout) {
      const resetLayout = createOriginResetTransferLayout(layout);
      layout.positions.set(resetLayout.positions);
      layout.velocities.set(resetLayout.velocities);
      const fixed = new Float32Array(layout.fixed.length);
      fixed.fill(Number.NaN);
      for (let i = 0; i < layout.nodeCount; i += 1) {
        fixed[i * 4 + 3] = 0;
      }
      layout.fixed.set(fixed);
      globalWorkerHandleRef.current?.post(
        {
          type: "updatePositions",
          generation: layout.generation,
          positions: resetLayout.positions,
          velocities: resetLayout.velocities,
        },
        [resetLayout.positions.buffer, resetLayout.velocities.buffer],
      );
      globalWorkerHandleRef.current?.post(
        {
          type: "updateConstraints",
          envelope: createSimulationUpdateEnvelope({
            channel: "constraints",
            revisions: createSimulationRevisionVector({
              generation: layout.generation,
              topology: layout.generation,
              constraints: 1,
            }),
            payload: { fixed },
          }),
        },
      );
    }
    get().runOriginAlignImpulse({
      collapseStrength: 0.8,
      collapseDurationMs: 200,
      releaseStrength: 0.22,
      releasePushStrength: 0.48,
    });
  },

  runOriginAlignImpulse: (options) => {
    const configState = useSimulationConfigStore.getState();
    runOriginAlignImpulse(
      {
        forceSpecs: configState.forceSpecs,
        patchForceSpec: configState.patchForceSpec,
        warmSimulation: configState.warmSimulation,
        coolSimulation: configState.coolSimulation,
      },
      options
    );
  },
}));

// Forward warm-request changes to the physics Worker.
useSimulationConfigStore.subscribe((state, prevState) => {
  if (state.simulationWarmRequests === prevState.simulationWarmRequests) return;
  const handle = globalWorkerHandleRef.current;
  if (!handle) return;
  const requests = state.simulationWarmRequests;
  const generation =
    useSimulationStore.getState().simulationLayout?.generation ??
    useSimulationStore.getState().simulationVersion;
  // The count first: the worker idles only once it knows no request is open (#185).
  handle.post({ type: "warmRequests", generation, count: requests.size });
  if (requests.size === 0) {
    handle.post({
      type: "setAlphaTarget",
      generation,
      value: getSimulationBaselineAlphaTarget(),
    });
    return;
  }
  const { alpha, alphaTarget } = resolveWarmPulse(requests);
  if (alpha <= 0 && alphaTarget <= 0) {
    // All active requests are keep-alives: wake the worker scheduler without
    // touching global alpha. A pulse(0, 0) would hard-zero in-flight settling.
    handle.post({
      type: "setAlphaTarget",
      generation,
      value: getSimulationBaselineAlphaTarget(),
    });
    return;
  }
  handle.post({ type: "pulse", generation, alpha, alphaTarget });
});

// A new layout mode rearranges the whole Scene, so a spot from before the switch no longer says
// where a node was (#75): forget every remembered position.
useSimulationStore.subscribe((state, prevState) => {
  if (state.layoutMode !== prevState.layoutMode) forgetAllRememberedPositions();
});

// The 2D and 3D switch lays the whole Scene out again: nodes a drag let go of join it (#109).
useSimulationConfigStore.subscribe((state, prevState) => {
  if (state.dimensionalityEpoch !== prevState.dimensionalityEpoch) state.releaseHeldNodes();
});
