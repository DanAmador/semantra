// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "../domain/presets";

import { applyKeptStrengths, PRESET_TUNING_STORAGE_KEY, usePresetTuningStore } from "./presetTuningStore";

const specsFor = (presetId: string) => {
  const preset = BUILT_IN_PRESETS.find((candidate) => candidate.id === presetId)!;
  return resolvePresetForceSpecs(preset, null, 3);
};

describe("presetTuningStore, strengths kept per browser", () => {
  afterEach(() => {
    usePresetTuningStore.setState({ strengths: {} });
    try {
      localStorage.clear();
    } catch {
      /* storage unavailable */
    }
  });

  it("keeps one force's strength", () => {
    usePresetTuningStore.getState().setStrength("force", ["charge"], "strength", -400);
    expect(usePresetTuningStore.getState().strengths.force.charge).toEqual({ param: "strength", value: -400 });
  });

  it("sets every force a slider moves together", () => {
    usePresetTuningStore.getState().setStrength("tree", ["x", "y", "z"], "strength", 0.6);
    const kept = usePresetTuningStore.getState().strengths.tree;
    expect(Object.keys(kept).sort()).toEqual(["x", "y", "z"]);
    expect(kept.y).toEqual({ param: "strength", value: 0.6 });
  });

  it("puts the gravity field's strength01 on top and keeps its sinks and mapping", () => {
    usePresetTuningStore.getState().setStrength("draft", ["gravitySinks"], "strength01", 0.3);
    const before = specsFor("draft");
    const after = applyKeptStrengths("draft", before);
    const gravityBefore = before.find((spec) => spec.id === "gravitySinks")!;
    const gravity = after.find((spec) => spec.id === "gravitySinks")!;
    const params = gravity.params as unknown as Record<string, unknown>;
    expect(params.strength01).toBe(0.3);
    expect(params.sinks).toBe((gravityBefore.params as unknown as Record<string, unknown>).sinks);
    expect(params.mapping).toBe((gravityBefore.params as unknown as Record<string, unknown>).mapping);
  });

  it("changes only the kept force and leaves the other specs as they were", () => {
    usePresetTuningStore.getState().setStrength("force", ["charge"], "strength", -400);
    const before = specsFor("force");
    const after = applyKeptStrengths("force", before);
    for (const spec of before) {
      const next = after.find((candidate) => candidate.id === spec.id)!;
      if (spec.id === "charge") {
        expect((next.params as unknown as Record<string, unknown>).strength).toBe(-400);
      } else {
        expect(next).toBe(spec);
      }
    }
  });

  it("returns the same specs when nothing is kept for the preset", () => {
    const specs = specsFor("force");
    expect(applyKeptStrengths("force", specs)).toBe(specs);
  });

  it("forgets a preset on reset", () => {
    usePresetTuningStore.getState().setStrength("force", ["charge"], "strength", -400);
    usePresetTuningStore.getState().resetPreset("force");
    expect(usePresetTuningStore.getState().strengths.force).toBeUndefined();
  });

  it("writes under its storage key", () => {
    usePresetTuningStore.getState().setStrength("force", ["charge"], "strength", -400);
    const raw = localStorage.getItem(PRESET_TUNING_STORAGE_KEY);
    expect(PRESET_TUNING_STORAGE_KEY).toBe("semantra.presetTuning.v1");
    expect(JSON.parse(raw ?? "{}").state.strengths.force.charge.value).toBe(-400);
  });
});
