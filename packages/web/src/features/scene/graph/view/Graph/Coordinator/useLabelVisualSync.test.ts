import { afterEach, describe, expect, it } from "vitest";

import { attributeUpdateTouchesLabel, labelTextFor } from "./useLabelVisualSync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { EMPTY_FOLD_PLAN } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";

// The reconciler is a pure ids->text diff-applier over the derivation-published label set;
// its end-to-end behavior is covered by the determinism property suite. The only pure
// helper left here is the label-text gate.
describe("attributeUpdateTouchesLabel (D17 reconcile gate)", () => {
  it("reconciles on a `set`/`remove` of the label attribute only", () => {
    expect(attributeUpdateTouchesLabel({ type: "set", name: "label", value: "x" } as never)).toBe(
      true
    );
    expect(
      attributeUpdateTouchesLabel({ type: "set", name: "isHovered", value: true } as never)
    ).toBe(false);
    expect(attributeUpdateTouchesLabel({ type: "remove", name: "label" } as never)).toBe(true);
  });

  it("reconciles on a `merge` whose delta includes label", () => {
    expect(
      attributeUpdateTouchesLabel({ type: "merge", data: { label: "x" } } as never)
    ).toBe(true);
    expect(
      attributeUpdateTouchesLabel({ type: "merge", data: { isDimmed: true } } as never)
    ).toBe(false);
  });

  it("falls back to 'includes label' for update/replace payloads", () => {
    expect(
      attributeUpdateTouchesLabel({ type: "update", attributes: { label: "x" } } as never)
    ).toBe(true);
    expect(
      attributeUpdateTouchesLabel({ type: "replace", attributes: { active: true } } as never)
    ).toBe(false);
  });
});

describe("labelTextFor (ticket semantra/supernodes/045)", () => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("hub", { id: "hub", label: "parse.ts", active: true });
  brain.mutate.addNode("loose", { id: "loose", label: "main.ts", active: true });

  afterEach(() => publishFoldPlan(brain, EMPTY_FOLD_PLAN));

  it("is the node's label with no fold, and its id for a node the brain has no label for", () => {
    expect(labelTextFor(brain, "hub")).toBe("parse.ts");
    expect(labelTextFor(brain, "not-in-the-brain")).toBe("not-in-the-brain");
  });

  it("reads a folded hub's Group name and count, and any other node as before", () => {
    publishFoldPlan(brain, {
      ...EMPTY_FOLD_PLAN,
      hubs: new Map([["hub", { hub: "hub", groupId: "g", label: "Around parse.ts", rung: 1, members: ["hub", "a", "b"] }]]),
    });
    expect(labelTextFor(brain, "hub")).toBe("Around parse.ts \u00b7 3");
    expect(labelTextFor(brain, "loose")).toBe("main.ts");
    // Listed second by an Ask answer, it reads as the answer names it.
    expect(labelTextFor(brain, "hub", 2)).toBe("2. parse.ts");
  });
});
