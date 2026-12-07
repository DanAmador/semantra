import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BUILT_IN_PRESETS,
  DEFAULT_SIMULATION_PRESET_ID,
  resolvePresetForceSpecs,
} from "@/features/scene/graph/simulation/domain/presets";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import { useSimulationConfigStore } from "@/shared/store";

const initialRuntimeState = useSimulationStore.getState();
const initialConfigState = useSimulationConfigStore.getState();

const resetSimulationStore = () => {
  useSimulationStore.setState({
    presetsById: initialRuntimeState.presetsById,
    presetIds: initialRuntimeState.presetIds,
    activePresetId: initialRuntimeState.activePresetId,
    layoutMode: initialRuntimeState.layoutMode,
  });
  useSimulationConfigStore.setState({
    forceSpecs: initialConfigState.forceSpecs,
    forceSpecsEpoch: initialConfigState.forceSpecsEpoch,
  });
};

describe("simulationStore defaults", () => {
  afterEach(() => {
    resetSimulationStore();
  });

  it("defaults to the force preset on first load", () => {
    const state = useSimulationStore.getState();
    const defaultPreset = BUILT_IN_PRESETS.find(
      (preset) => preset.id === DEFAULT_SIMULATION_PRESET_ID
    );

    expect(DEFAULT_SIMULATION_PRESET_ID).toBe("force");
    expect(defaultPreset?.layoutMode).toBe("force");
    expect(state.activePresetId).toBe(DEFAULT_SIMULATION_PRESET_ID);
    expect(state.layoutMode).toBe("force");
    expect(useSimulationConfigStore.getState().forceSpecs).toEqual(
      resolvePresetForceSpecs(defaultPreset ?? BUILT_IN_PRESETS[0], null)
    );
  });

  it("falls back to the force preset when deleting the active custom preset", () => {
    const customPresetId = "preset:test";
    const state = useSimulationStore.getState();

    state.upsertPreset({
      id: customPresetId,
      label: "Custom",
      iconKey: "custom",
      layoutMode: "cluster",
      contribution: { patches: [] },
    });
    state.applyPreset(customPresetId);
    useSimulationStore.getState().deletePreset(customPresetId);

    const nextState = useSimulationStore.getState();
    expect(nextState.activePresetId).toBe(DEFAULT_SIMULATION_PRESET_ID);
    expect(nextState.layoutMode).toBe("force");
  });
});

describe("warm-request forwarding (PX1)", () => {
  beforeEach(() => {
    // Other suites schedule real-timer warm requests that outlive their own test;
    // clear stray requests so this test's aggregate alpha reflects only its own.
    useSimulationConfigStore.getState().simulationWarmRequests.forEach((_, reason) => {
      useSimulationConfigStore.getState().coolSimulation(reason);
    });
  });

  it("keep-alive-only warm requests wake the scheduler without pulsing alpha", () => {
    const posts: Array<{ type: string }> = [];
    const previousHandle = globalWorkerHandleRef.current;
    globalWorkerHandleRef.current = {
      post: (msg) => {
        posts.push(msg as { type: string });
      },
      terminate: () => {},
    };
    try {
      useSimulationConfigStore
        .getState()
        .warmSimulation("px1-keepalive", { alpha: 0, alphaTarget: 0 });
      expect(posts.some((m) => m.type === "pulse")).toBe(false);
      expect(posts.some((m) => m.type === "setAlphaTarget")).toBe(true);
    } finally {
      useSimulationConfigStore.getState().coolSimulation("px1-keepalive");
      globalWorkerHandleRef.current = previousHandle;
    }
  });
});

describe("the layout re-running lets held nodes go (#109)", () => {
  beforeEach(() => {
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["held"]) });
  });
  afterEach(() => {
    useSimulationConfigStore.setState({ heldNodeIds: new Set() });
    resetSimulationStore();
  });

  it("a preset switch or reset lets them go", () => {
    useSimulationStore.getState().applyPreset("cluster");
    expect(useSimulationConfigStore.getState().heldNodeIds.size).toBe(0);

    useSimulationConfigStore.setState({ heldNodeIds: new Set(["held"]) });
    useSimulationStore.getState().applyPreset("cluster");
    expect(useSimulationConfigStore.getState().heldNodeIds.size).toBe(0);
  });

  it("the 2D and 3D switch lets them go", () => {
    const frame = useSimulationConfigStore.getState().projectionFrame;
    useSimulationConfigStore.getState().setDimensionality(frame ? 3 : 2);
    expect(useSimulationConfigStore.getState().heldNodeIds.size).toBe(0);
    useSimulationConfigStore.getState().setProjectionFrame(frame);
  });
});
