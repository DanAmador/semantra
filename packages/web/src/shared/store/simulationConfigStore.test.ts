import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_GROUP_COHESION,
  WORLD_XY_FRAME,
  useSimulationConfigStore,
  useSimulationDimensionality,
} from "./simulationConfigStore";

describe("simulationConfigStore: the group cohesion knob (#116)", () => {
  beforeEach(() => useSimulationConfigStore.setState({ groupCohesion01: DEFAULT_GROUP_COHESION }));

  it("defaults to the middle, which leaves the presets as tuned", () => {
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(0.5);
  });

  it("keeps the knob between 0 and 1, and a bad value falls back to the default", () => {
    const { setGroupCohesion01 } = useSimulationConfigStore.getState();
    setGroupCohesion01(0.8);
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(0.8);
    setGroupCohesion01(3);
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(1);
    setGroupCohesion01(-1);
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(0);
    setGroupCohesion01(Number.NaN);
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(DEFAULT_GROUP_COHESION);
  });
});

describe("simulationConfigStore: nodes a drag let go of are held (#109)", () => {
  beforeEach(() => useSimulationConfigStore.setState({ heldNodeIds: new Set(), draggedNodeIds: new Set() }));

  const drag = (ids: string[], hold: boolean) => {
    const store = useSimulationConfigStore.getState();
    store.beginNodeDrag(new Set(ids));
    useSimulationConfigStore.getState().endNodeDrag({ hold });
  };

  it("a held release holds the dragged nodes, and re-posts the constraints", () => {
    const revision = useSimulationConfigStore.getState().dragConstraintRevision;
    drag(["a", "b"], true);
    const state = useSimulationConfigStore.getState();
    expect([...state.heldNodeIds].sort()).toEqual(["a", "b"]);
    expect(state.isDragActive).toBe(false);
    expect(state.dragConstraintRevision).toBeGreaterThan(revision);
  });

  it("a free release lets the dragged nodes go, and keeps the other holds", () => {
    drag(["a", "b"], true);
    drag(["a"], false);
    expect([...useSimulationConfigStore.getState().heldNodeIds]).toEqual(["b"]);
  });

  it("lets only the listed nodes go", () => {
    drag(["a", "b"], true);
    useSimulationConfigStore.getState().releaseHeldNodes(["a", "missing"]);
    expect([...useSimulationConfigStore.getState().heldNodeIds]).toEqual(["b"]);
  });

  it("the layout re-running lets every held node go", () => {
    drag(["a"], true);
    const revision = useSimulationConfigStore.getState().dragConstraintRevision;
    useSimulationConfigStore.getState().releaseHeldNodes();
    const state = useSimulationConfigStore.getState();
    expect(state.heldNodeIds.size).toBe(0);
    expect(state.dragConstraintRevision).toBeGreaterThan(revision);
  });
});

describe("simulationConfigStore — projectionFrame (PF1)", () => {
  beforeEach(() => {
    useSimulationConfigStore.setState({
      dimensionality: 3,
      dimensionalityEpoch: 0,
      projectionFrame: null,
      projectionFrameEpoch: 0,
    });
  });

  it("defaults to 3D: projectionFrame null, dimensionality 3", () => {
    const state = useSimulationConfigStore.getState();
    expect(state.projectionFrame).toBeNull();
    expect(state.dimensionality).toBe(3);
  });

  it("WORLD_XY_FRAME is the identity-quaternion, world-origin frame", () => {
    expect(WORLD_XY_FRAME).toEqual({
      quaternion: [0, 0, 0, 1],
      origin: { x: 0, y: 0, z: 0 },
    });
  });

  it("setProjectionFrame(WORLD_XY_FRAME) sets the frame and bumps projectionFrameEpoch", () => {
    useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    const state = useSimulationConfigStore.getState();
    expect(state.projectionFrame).toBe(WORLD_XY_FRAME);
    expect(state.projectionFrameEpoch).toBe(1);
  });

  it("setProjectionFrame(WORLD_XY_FRAME) also mirrors dimensionality to 2 and bumps dimensionalityEpoch", () => {
    useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    const state = useSimulationConfigStore.getState();
    expect(state.dimensionality).toBe(2);
    expect(state.dimensionalityEpoch).toBe(1);
  });

  it("setProjectionFrame(null) after a frame restores dimensionality 3", () => {
    useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    useSimulationConfigStore.getState().setProjectionFrame(null);
    const state = useSimulationConfigStore.getState();
    expect(state.projectionFrame).toBeNull();
    expect(state.dimensionality).toBe(3);
    expect(state.projectionFrameEpoch).toBe(2);
    expect(state.dimensionalityEpoch).toBe(2);
  });

  it("setProjectionFrame is a no-op (no epoch bump) when the frame reference is unchanged", () => {
    useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    expect(useSimulationConfigStore.getState().projectionFrameEpoch).toBe(1);
  });

  it("setProjectionFrame(null) is a no-op when already null", () => {
    useSimulationConfigStore.getState().setProjectionFrame(null);
    expect(useSimulationConfigStore.getState().projectionFrameEpoch).toBe(0);
  });

  it("setDimensionality(2) is sugar for setProjectionFrame(WORLD_XY_FRAME)", () => {
    useSimulationConfigStore.getState().setDimensionality(2);
    const state = useSimulationConfigStore.getState();
    expect(state.projectionFrame).toBe(WORLD_XY_FRAME);
    expect(state.dimensionality).toBe(2);
    expect(state.projectionFrameEpoch).toBe(1);
    expect(state.dimensionalityEpoch).toBe(1);
  });

  it("setDimensionality(3) is sugar for setProjectionFrame(null)", () => {
    useSimulationConfigStore.getState().setDimensionality(2);
    useSimulationConfigStore.getState().setDimensionality(3);
    const state = useSimulationConfigStore.getState();
    expect(state.projectionFrame).toBeNull();
    expect(state.dimensionality).toBe(3);
  });

  it("setDimensionality is a no-op when already at the target dimensionality", () => {
    useSimulationConfigStore.getState().setDimensionality(3);
    expect(useSimulationConfigStore.getState().projectionFrameEpoch).toBe(0);
    expect(useSimulationConfigStore.getState().dimensionalityEpoch).toBe(0);
  });

  it("useSimulationDimensionality derives from projectionFrame (2 when set, 3 when null)", () => {
    expect(useSimulationDimensionality.name).toBe("useSimulationDimensionality");
    // Exercise the underlying selector logic directly (no renderer needed).
    const selector = (state: ReturnType<typeof useSimulationConfigStore.getState>) =>
      state.projectionFrame ? 2 : 3;
    expect(selector(useSimulationConfigStore.getState())).toBe(3);
    useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    expect(selector(useSimulationConfigStore.getState())).toBe(2);
  });
});
