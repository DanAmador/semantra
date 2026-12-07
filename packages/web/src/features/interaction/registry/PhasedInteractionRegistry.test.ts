import { describe, expect, it } from "vitest";

import type { AllIntents } from "@/features/interaction/intents";
import type { InteractionHandler } from "@/features/interaction/InteractionRegistry";
import { PhasedInteractionRegistry } from "@/features/interaction/registry/PhasedInteractionRegistry";

const baseIntent: AllIntents = {
  type: "hover",
  pointer: { id: 1, source: "mouse" },
  target: { type: "canvas", id: null },
  timestamp: 0,
  modifiers: { shift: false, ctrl: false, alt: false, meta: false },
};

const createHandler = (
  label: string,
  calls: string[],
  consume = false
): InteractionHandler => ({
  canHandle: () => true,
  handle: () => {
    calls.push(label);
    return consume;
  },
});

describe("PhasedInteractionRegistry", () => {
  it("keeps registration order within the same phase and priority", () => {
    const registry = new PhasedInteractionRegistry();
    const calls: string[] = [];

    registry.register("first", createHandler("first", calls, true));
    registry.register("second", createHandler("second", calls));

    const consumed = registry.handleIntent(baseIntent);

    expect(consumed).toBe(true);
    expect(calls).toEqual(["first"]);
  });

  it("respects phase boundaries when soft-consuming", () => {
    const registry = new PhasedInteractionRegistry();
    const calls: string[] = [];

    registry.register("capture-soft", createHandler("capture-soft", calls, true), {
      phase: "capture",
      consume: "soft",
    });
    registry.register("capture-skip", createHandler("capture-skip", calls), {
      phase: "capture",
    });
    registry.register("target-next", createHandler("target-next", calls, true), {
      phase: "target",
    });

    const consumed = registry.handleIntent(baseIntent);

    expect(consumed).toBe(true);
    expect(calls).toEqual(["capture-soft", "target-next"]);
  });

  it("runs higher priority handlers first within a phase", () => {
    const registry = new PhasedInteractionRegistry();
    const calls: string[] = [];

    registry.register("low", createHandler("low", calls), { priority: 0 });
    registry.register("high", createHandler("high", calls, true), { priority: 10 });

    registry.handleIntent(baseIntent);

    expect(calls).toEqual(["high"]);
  });
});
