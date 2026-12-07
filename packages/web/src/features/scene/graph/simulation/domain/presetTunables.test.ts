import { describe, expect, it } from "vitest";

import { BUILT_IN_PRESETS, getPresetTunableForces, presetForceIds, STANDARD_FORCE_IDS } from "./presets";

/**
 * The table SimulationModeSwitcher hard-coded before (PRESET_FORCE_IDS), kept here to prove the move is
 * verbatim, with one recorded exception: draft's `clusterMeta` is dropped (pre-flight P13), because that
 * force has no strength-like parameter for a slider to move (its params are radius, spread and jitter).
 */
const OLD_TABLE: Record<string, string[]> = {
  cluster: ["link", "charge", "collide", "x", "y", "z"],
  radial: ["radial", "link", "collide"],
  force: ["charge", "link", "collide"],
  tree: ["x", "y", "z", "link", "collide"],
  placed: ["x", "y", "z"],
  draft: ["link", "charge", "collide", "radial", "x", "y", "z", "gravitySinks"],
};

describe("preset tunable forces", () => {
  it("carries the old table as data on each built-in preset", () => {
    for (const preset of BUILT_IN_PRESETS) expect(presetForceIds(preset)).toEqual(OLD_TABLE[preset.id]);
  });

  it("gives a preset without data every standard force, one slider each", () => {
    const custom = { ...BUILT_IN_PRESETS[0], id: "preset:mine", tunableForces: undefined };
    expect(getPresetTunableForces(custom).map((force) => force.forceIds)).toEqual(STANDARD_FORCE_IDS.map((id) => [id]));
  });

  it("moves the gravity field through its real parameter, strength01", () => {
    const draft = BUILT_IN_PRESETS.find((preset) => preset.id === "draft");
    const gravity = draft && getPresetTunableForces(draft).find((force) => force.forceIds.includes("gravitySinks"));
    expect(gravity?.param).toBe("strength01");
  });

  it("labels every slider without an em dash", () => {
    for (const preset of BUILT_IN_PRESETS)
      for (const force of getPresetTunableForces(preset)) expect(force.label).not.toMatch(/—/);
  });
});
