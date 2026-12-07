import { describe, expect, it } from "vitest";

import { buildWorkerReheat } from "./buildWorkerReheat";

import type { ForceFramePlan } from "@/features/scene/graph/simulation/domain/pipelineUtils";

const makePlan = (overrides: Partial<ForceFramePlan["pipelineDiff"]> & {
  currentMode?: string;
  interactionActive?: boolean;
  simulationWarmRequestCount?: number;
} = {}): ForceFramePlan => ({
  mergedSpecs: [],
  nextForceIds: new Set<string>(),
  // ctx is not read by buildWorkerReheat; cast a minimal stub.
  ctx: {} as ForceFramePlan["ctx"],
  currentMode: overrides.currentMode ?? "default",
  interactionActive: overrides.interactionActive ?? false,
  simulationWarmRequestCount: overrides.simulationWarmRequestCount ?? 0,
  pipelineDiff: {
    pipelineEpoch: 0,
    pipelineChanged: overrides.pipelineChanged ?? false,
    pipelineShapeUnchanged: overrides.pipelineShapeUnchanged ?? true,
    nextPipelineSignature: overrides.nextPipelineSignature ?? "sig",
    structureChanged: overrides.structureChanged ?? false,
  },
});

describe("buildWorkerReheat", () => {
  it("passes through plan fields", () => {
    const reheat = buildWorkerReheat(
      makePlan({
        currentMode: "radial",
        interactionActive: true,
        simulationWarmRequestCount: 5,
        structureChanged: true,
      }),
      false,
    );
    expect(reheat.currentMode).toBe("radial");
    expect(reheat.interactionActive).toBe(true);
    expect(reheat.simulationWarmRequestCount).toBe(5);
    expect(reheat.structureChanged).toBe(true);
  });

  it("forces pipelineChanged when node active signature changed", () => {
    const reheat = buildWorkerReheat(makePlan({ pipelineChanged: false }), true);
    expect(reheat.pipelineChanged).toBe(true);
  });

  it("keeps pipelineChanged true when the plan already changed", () => {
    const reheat = buildWorkerReheat(makePlan({ pipelineChanged: true }), false);
    expect(reheat.pipelineChanged).toBe(true);
  });

  it("clears pipelineShapeUnchanged when node active signature changed", () => {
    const reheat = buildWorkerReheat(
      makePlan({ pipelineShapeUnchanged: true }),
      true,
    );
    expect(reheat.pipelineShapeUnchanged).toBe(false);
  });

  it("preserves pipelineShapeUnchanged when nothing else changed", () => {
    const reheat = buildWorkerReheat(
      makePlan({ pipelineShapeUnchanged: true }),
      false,
    );
    expect(reheat.pipelineShapeUnchanged).toBe(true);
  });

  it("threads structureDelta through to the reheat payload", () => {
    const delta = { added: 2, removed: 1, total: 500 };
    const reheat = buildWorkerReheat(makePlan({ structureChanged: true }), false, delta);
    expect(reheat.structureDelta).toEqual(delta);
    expect(reheat.structureChanged).toBe(true);
  });

  it("omits structureDelta when the host has none", () => {
    const reheat = buildWorkerReheat(makePlan({ structureChanged: true }), false, undefined);
    expect(reheat.structureDelta).toBeUndefined();
  });
});
