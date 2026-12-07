import { afterEach, describe, expect, it } from "vitest";

import { applyWorkspacePhysics, serializeWorkspaceWithPhysics } from "./scenePhysics";

import { DEFAULT_SIMULATION_PRESET_ID } from "@/features/scene/graph/simulation/domain/presets";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";

const EMPTY = { version: 1 as const, sources: [], namedQueries: [] };

afterEach(() => {
  useSimulationStore.getState().applyPreset(DEFAULT_SIMULATION_PRESET_ID);
});

describe("scenePhysics", () => {
  it("keeps the physics mode with the doc, and puts it back on open (Real places)", () => {
    useSimulationStore.getState().applyPreset("placed");
    const doc = serializeWorkspaceWithPhysics();
    expect(doc.simulationPresetId).toBe("placed");

    useSimulationStore.getState().applyPreset("force");
    applyWorkspacePhysics(doc);
    expect(useSimulationStore.getState().activePresetId).toBe("placed");
    expect(useSimulationStore.getState().layoutMode).toBe("placed");
  });

  it("leaves the mode alone for a doc without one, or with one this build lacks", () => {
    useSimulationStore.getState().applyPreset("force");
    applyWorkspacePhysics(EMPTY);
    applyWorkspacePhysics({ ...EMPTY, simulationPresetId: "preset:mine:123" });
    expect(useSimulationStore.getState().activePresetId).toBe("force");
  });
});
