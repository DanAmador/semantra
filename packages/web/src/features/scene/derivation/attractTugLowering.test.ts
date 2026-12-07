import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearLocalizedTugsForTest,
  enqueueLocalizedTug,
  expireLocalizedTugs,
  getActiveLocalizedTugs,
  LOCAL_QUERY_TUG_FORCE_ID,
  LOCAL_QUERY_TUG_OVERLAY_ID,
  LOCAL_QUERY_TUG_WARM_REASON,
  SYSTEM_ATTRACT_TUG_QUERY_ID,
  upsertLocalizedTugs,
} from "@/features/scene/derivation/attractTugLowering";
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import { useSimulationConfigStore } from "@/shared/store";

describe("attractTugLowering", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    clearLocalizedTugsForTest();
  });

  afterEach(() => {
    clearLocalizedTugsForTest();
    vi.useRealTimers();
  });

  it("contributes one local query tug force while active", () => {
    enqueueLocalizedTug({
      id: "tug-1",
      targetNodeId: "target",
      nodeIds: ["leaf"],
      direction: "in",
      durationMs: 100,
      startedAt: Date.now(),
      strength01: 0.5,
      damping01: 0.5,
      radius01: 0.1,
    });

    expect(getActiveLocalizedTugs()).toHaveLength(1);
    expect(
      useSimulationConfigStore
        .getState()
        .simulationWarmRequests.has(LOCAL_QUERY_TUG_WARM_REASON),
    ).toBe(true);

    const contribution = useSimulationConfigStore
      .getState()
      .getActiveForceOverlayContributions()
      .find((item) =>
        item.forceSpecs?.some((spec) => spec.id === LOCAL_QUERY_TUG_FORCE_ID),
      );

    expect(contribution?.forceSpecs?.[0]).toMatchObject({
      id: LOCAL_QUERY_TUG_FORCE_ID,
      type: FORCE_TYPES.LOCAL_QUERY_TUGS,
      enabled: true,
    });
  });

  it("expires the overlay and warm request when the tug window closes", () => {
    enqueueLocalizedTug({
      id: "tug-1",
      targetNodeId: "target",
      nodeIds: ["leaf"],
      direction: "out",
      durationMs: 100,
      startedAt: Date.now(),
      strength01: 0.5,
      damping01: 0.5,
      radius01: 0.5,
    });

    vi.advanceTimersByTime(151);
    expireLocalizedTugs(Date.now());

    expect(getActiveLocalizedTugs()).toHaveLength(0);
    expect(
      useSimulationConfigStore
        .getState()
        .simulationWarmRequests.has(LOCAL_QUERY_TUG_WARM_REASON),
    ).toBe(false);
    expect(
      useSimulationConfigStore
        .getState()
        .getActiveForceOverlayContributions()
        .some((item) =>
          item.forceSpecs?.some((spec) => spec.id === LOCAL_QUERY_TUG_FORCE_ID),
        ),
    ).toBe(false);
  });

  it("replaces matching tug ids without duplicating the overlay payload", () => {
    enqueueLocalizedTug({
      id: "semantic-expansion:parent:leaf",
      targetNodeId: "parent",
      nodeIds: ["leaf"],
      direction: "out",
      durationMs: 100,
      startedAt: Date.now(),
      strength01: 0.5,
      damping01: 0.5,
      radius01: 0.2,
    });

    upsertLocalizedTugs([{
      id: "semantic-expansion:parent:leaf",
      targetNodeId: "parent",
      nodeIds: ["leaf"],
      direction: "out",
      durationMs: 100,
      startedAt: Date.now(),
      strength01: 0.7,
      damping01: 0.5,
      radius01: 0.35,
      targetDirection: { x: 1, y: 0, z: 0 },
    }]);

    expect(getActiveLocalizedTugs()).toEqual([expect.objectContaining({
      id: "semantic-expansion:parent:leaf",
      strength01: 0.7,
      targetDirection: { x: 1, y: 0, z: 0 },
    })]);
  });

  it("registers a query-scoped force layer citing the witness query (PX9)", () => {
    enqueueLocalizedTug({
      id: "px9-tug",
      targetNodeId: "hub",
      nodeIds: ["leaf-a"],
      direction: "in",
      durationMs: 100,
      startedAt: Date.now(),
      strength01: 0.5,
      damping01: 0.5,
      radius01: 0,
    });

    const layer = useSimulationConfigStore
      .getState()
      .describeForceLayers()
      .find((l) => l.id === LOCAL_QUERY_TUG_OVERLAY_ID);

    expect(layer).toMatchObject({
      origin: "query",
      scope: { kind: "queryResult", queryId: SYSTEM_ATTRACT_TUG_QUERY_ID },
      warm: "keep-alive",
      active: true,
    });
  });
});

describe("keep-alive warm contract (PX1)", () => {
  it("enqueue registers a zero-alpha keep-alive warm request", () => {
    enqueueLocalizedTug({
      id: "px1-tug",
      targetNodeId: "hub",
      nodeIds: ["leaf-a"],
      direction: "in",
      durationMs: 200,
      startedAt: Date.now(),
      strength01: 0.5,
      damping01: 0.5,
      radius01: 0,
    });
    const request = useSimulationConfigStore
      .getState()
      .simulationWarmRequests.get(LOCAL_QUERY_TUG_WARM_REASON);
    expect(request).toEqual({ alpha: 0, alphaTarget: 0 });
  });
});
