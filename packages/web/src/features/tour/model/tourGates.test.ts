import { describe, expect, it } from "vitest";
import { isGateSatisfied, nextLatch } from "./tourGates";
import type { TourSnapshot } from "./tourSnapshot";

const base: TourSnapshot = {
  hoveredEdgeCount: 0,
  structuralQueryCount: 0,
  structuralQueryCountAtStepStart: 0,
  disabledQueryCount: 0,
  disabledQueryCountAtStepStart: 0,
  paletteOpen: false,
  inspectorOpen: false,
  selectionKey: "",
  selectionKeyAtStepStart: "",
  blockSettled: false,
};

describe("isGateSatisfied", () => {
  describe("node-inspected", () => {
    it("needs the Inspector open on a node that was selected after the step began", () => {
      expect(isGateSatisfied("node-inspected", base)).toBe(false);
      expect(isGateSatisfied("node-inspected", { ...base, selectionKey: "ada" })).toBe(false);
      expect(isGateSatisfied("node-inspected", { ...base, inspectorOpen: true, selectionKey: "ada" })).toBe(true);
    });

    it("is not satisfied by a node that was already selected when the step began", () => {
      const entered = { ...base, inspectorOpen: true, selectionKey: "ada", selectionKeyAtStepStart: "ada" };
      expect(isGateSatisfied("node-inspected", entered)).toBe(false);
    });

    it("is satisfied by a different node picked after the step began", () => {
      const picked = { ...base, inspectorOpen: true, selectionKey: "bob", selectionKeyAtStepStart: "ada" };
      expect(isGateSatisfied("node-inspected", picked)).toBe(true);
    });

    it("waits for the step's baseline to be sampled", () => {
      const unsampled = { ...base, inspectorOpen: true, selectionKey: "ada", selectionKeyAtStepStart: undefined };
      expect(isGateSatisfied("node-inspected", unsampled)).toBe(false);
    });
  });

  // A shared document from a newer build can carry a gate this build has never heard of.
  it("treats a gate it does not know as satisfied", () => {
    expect(isGateSatisfied("from-a-newer-build" as never, base)).toBe(true);
  });

  it("block-settled follows the reconcile flag", () => {
    expect(isGateSatisfied("block-settled", base)).toBe(false);
    expect(isGateSatisfied("block-settled", { ...base, blockSettled: true })).toBe(true);
  });

  it("edge-hovered fires while an edge is hovered", () => {
    expect(isGateSatisfied("edge-hovered", base)).toBe(false);
    expect(isGateSatisfied("edge-hovered", { ...base, hoveredEdgeCount: 1 })).toBe(true);
  });

  it("material-added compares against the step-start baseline, not a named operation", () => {
    // Right-click Expand mints {kind:"lookup"}, so watching for an `expand`
    // operation never fires. Counting is route-agnostic.
    expect(
      isGateSatisfied("material-added", {
        ...base,
        blockSettled: true,
        structuralQueryCountAtStepStart: 2,
        structuralQueryCount: 3,
      }),
    ).toBe(true);
    expect(
      isGateSatisfied("material-added", {
        ...base,
        blockSettled: true,
        structuralQueryCountAtStepStart: 2,
        structuralQueryCount: 2,
      }),
    ).toBe(false);
  });

  // `query-toggled`'s baseline is sampled when the beat's own reconcile SETTLES.
  // Before that it is a placeholder, and a beat that switches its own queries
  // off would otherwise satisfy its gate by itself.
  it("query-toggled cannot fire before the beat has settled", () => {
    expect(
      isGateSatisfied("query-toggled", {
        ...base,
        disabledQueryCountAtStepStart: 0,
        disabledQueryCount: 1,
      }),
    ).toBe(false);
  });

  // Review M5. `material-added` counts only the visitor's own queries (outside
  // the tour's universe), which the beat's reconcile cannot move, so it needs no
  // settle. Waiting for settle swallowed an Expand made while the beat loaded.
  it("material-added fires even while the beat is still loading", () => {
    expect(
      isGateSatisfied("material-added", {
        ...base,
        blockSettled: false,
        structuralQueryCountAtStepStart: 0,
        structuralQueryCount: 1,
      }),
    ).toBe(true);
  });

  it("query-toggled fires when something has been switched off since the step began", () => {
    expect(isGateSatisfied("query-toggled", { ...base, blockSettled: true })).toBe(false);
    expect(
      isGateSatisfied("query-toggled", {
        ...base,
        blockSettled: true,
        disabledQueryCountAtStepStart: 0,
        disabledQueryCount: 1,
      }),
    ).toBe(true);
  });

  // The "Everything you see is a query" beat ships with one tour query switched
  // off, and its copy invites switching things back on. Only counting switch-OFFs
  // made the natural first move (turn the off one on) move the gate AWAY from
  // satisfied.
  it("query-toggled also fires when something has been switched back ON", () => {
    expect(
      isGateSatisfied("query-toggled", {
        ...base,
        blockSettled: true,
        disabledQueryCountAtStepStart: 1,
        disabledQueryCount: 0,
      }),
    ).toBe(true);
  });

  it("palette-opened follows the palette", () => {
    expect(isGateSatisfied("palette-opened", base)).toBe(false);
    expect(isGateSatisfied("palette-opened", { ...base, paletteOpen: true })).toBe(true);
  });
});

describe("nextLatch", () => {
  it("latches on and never releases within the step", () => {
    // The old design re-locked Next as the pointer travelled toward it, because
    // `hoveredEdgeKeys` empties on mouse-out. Latching is what fixes that.
    const hovering = { ...base, hoveredEdgeCount: 1 };
    expect(nextLatch(false, "edge-hovered", hovering)).toBe(true);
    expect(nextLatch(true, "edge-hovered", base)).toBe(true);
  });

  it("an absent gate is always satisfied", () => {
    expect(nextLatch(false, undefined, base)).toBe(true);
  });

  it("stays locked while an unmet gate is present", () => {
    expect(nextLatch(false, "edge-hovered", base)).toBe(false);
  });
});
