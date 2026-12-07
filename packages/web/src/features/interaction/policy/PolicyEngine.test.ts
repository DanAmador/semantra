import { describe, expect, it } from "vitest";

import {
  defaultInteractionPolicy,
  type InteractionPolicy,
} from "@/features/interaction/policy/InteractionPolicy";
import { shouldLockCamera } from "@/features/interaction/policy/PolicyEngine";

describe("shouldLockCamera", () => {
  it("locks on matching trigger and button", () => {
    const policy: InteractionPolicy = {
      ...defaultInteractionPolicy,
      lockCameraOn: "pointerDown",
      lockCameraForButtons: [1],
    };

    const locked = shouldLockCamera(policy, {
      trigger: "pointerDown",
      button: 1,
      isCanvas: false,
    });

    expect(locked).toBe(true);
  });

  it("does not lock when trigger does not match", () => {
    const policy: InteractionPolicy = {
      ...defaultInteractionPolicy,
      lockCameraOn: "dragStart",
    };

    const locked = shouldLockCamera(policy, {
      trigger: "pointerDown",
      button: 1,
    });

    expect(locked).toBe(false);
  });

  it("does not lock for non-allowed buttons", () => {
    const policy: InteractionPolicy = {
      ...defaultInteractionPolicy,
      lockCameraForButtons: [1],
    };

    const locked = shouldLockCamera(policy, {
      trigger: "pointerDown",
      button: 2,
    });

    expect(locked).toBe(false);
  });

  it("skips camera locks for canvas when pass-through is allowed", () => {
    const policy: InteractionPolicy = {
      ...defaultInteractionPolicy,
      allowCanvasDragPassThrough: true,
    };

    const locked = shouldLockCamera(policy, {
      trigger: "dragStart",
      button: 1,
      isCanvas: true,
    });

    expect(locked).toBe(false);
  });
});
