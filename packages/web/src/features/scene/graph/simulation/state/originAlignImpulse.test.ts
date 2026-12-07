import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runOriginAlignImpulse } from "./originAlignImpulse";

import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";

/** A stand-in for the config store: the originAlign spec and the warm requests. */
const makeState = () => {
  const warm = new Map<string, { alpha?: number; alphaTarget?: number }>();
  const state = {
    forceSpecs: [
      { id: "originAlign", type: "originAlign", enabled: true, params: { strength: 0.18, respectFixed: true } },
    ] as unknown as ForceSpec[],
    patchForceSpec: (id: string, patch: { params?: ForceSpec["params"]; enabled?: boolean }) => {
      state.forceSpecs = state.forceSpecs.map((spec) => (spec.id === id ? { ...spec, ...patch } : spec));
    },
    warmSimulation: (reason: string, options?: { alpha?: number; alphaTarget?: number }) => {
      warm.set(reason, options ?? {});
    },
    coolSimulation: (reason: string) => {
      warm.delete(reason);
    },
  };
  const strength = () =>
    (state.forceSpecs.find((spec) => spec.id === "originAlign")!.params as { strength: number }).strength;
  return { state, warm, strength };
};

describe("runOriginAlignImpulse (#109)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("warms the Scene for its collapse and release, then cools it and restores the pull", () => {
    const { state, warm, strength } = makeState();
    runOriginAlignImpulse(state);
    expect(warm.size).toBe(1);
    expect(strength()).toBe(0.7);

    vi.runAllTimers();
    expect(warm.size).toBe(0);
    expect(strength()).toBe(0.18);
  });

  it("a second impulse before the first is done leaves no warm request behind, and the pull as it was", () => {
    // The preset switcher runs one per click twice (its item's click and the group's value
    // change), and a load can switch the preset right after. The first impulse's timers were
    // cancelled, so its warm request stayed forever: the Scene never cooled (alpha held at 0.7,
    // every node moving), and the pull stayed at the collapse strength.
    const { state, warm, strength } = makeState();
    runOriginAlignImpulse(state);
    vi.advanceTimersByTime(5);
    runOriginAlignImpulse(state);
    expect(warm.size).toBe(1);

    vi.runAllTimers();
    expect(warm.size).toBe(0);
    expect(strength()).toBe(0.18);
  });
});
