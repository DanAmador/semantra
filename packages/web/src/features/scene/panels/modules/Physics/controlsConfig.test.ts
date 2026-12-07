import { describe, expect, it } from "vitest";

import { FORCE_EDITOR_CONFIGS, forceFieldHint } from "./controlsConfig";

import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";

const field = (force: "link" | "collide", key: string) => {
  const found = FORCE_EDITOR_CONFIGS[force].groups.flatMap((group) => [...group.fields]).find((entry) => entry.key === key);
  if (!found) throw new Error(`no ${force}.${key} slider`);
  return found;
};

/** Whether a slider can show `value` and come back to it: inside its range, on one of its steps. */
const reachable = (slider: { min: number; max: number; step?: number }, value: number) => {
  const steps = (value - slider.min) / (slider.step ?? 0.01);
  return value >= slider.min && value <= slider.max && Math.abs(steps - Math.round(steps)) < 1e-9;
};

describe("the physics panel's sliders", () => {
  // The Tree preset's two lengths went under the old ranges in #207 (30 against a floor of 50, 9
  // against 10): the thumb sat pinned, the first nudge jumped the tree to another size, and only
  // Reset came back.
  it.each(BUILT_IN_PRESETS.map((preset) => [preset.id, preset] as const))(
    "can show and return to the %s preset's link distance and collide radius",
    (_id, preset) => {
      const specs = resolvePresetForceSpecs(preset, null, 3);
      const link = specs.find((spec) => spec.id === "link")!.params as { distance: number };
      const collide = specs.find((spec) => spec.id === "collide")!.params as { radiusBase: number };

      expect(reachable(field("link", "distance"), link.distance), `distance ${link.distance}`).toBe(true);
      expect(reachable(field("collide", "radiusBase"), collide.radiusBase), `radius ${collide.radiusBase}`).toBe(true);
    },
  );
});

describe("forceFieldHint", () => {
  it("says what the two lengths mean in Tree mode, and nothing elsewhere", () => {
    expect(forceFieldHint("link", "distance", "tree")).toMatch(/shortest distance from a node to its child/);
    expect(forceFieldHint("collide", "radiusBase", "tree")).toMatch(/least room a node keeps/);
    expect(forceFieldHint("link", "strength", "tree")).toBeUndefined();
    expect(forceFieldHint("link", "distance", "force")).toBeUndefined();
    expect(forceFieldHint("collide", "radiusBase", "cluster")).toBeUndefined();
  });

  it("uses no em dash", () => {
    expect(forceFieldHint("link", "distance", "tree")).not.toContain("—");
    expect(forceFieldHint("collide", "radiusBase", "tree")).not.toContain("—");
  });
});
