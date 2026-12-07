// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import type { Vector3Like } from "three";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { projectionFrameFromView } from "@/features/scene/camera/cameraProjectionFrame";
import {
  planeNormalFromQuaternion,
  projectPointOntoPlane,
  signedPlaneDistance,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { useSinkFrameProjection } from "@/features/scene/graph/simulation/hooks/useSinkFrameProjection";
import {
  useSimulationConfigStore,
  WORLD_XY_FRAME,
} from "@/shared/store/simulationConfigStore";

const SINK_ID = "sink-oblique";

const seedSinkAt = (position: Vector3Like) => {
  useNamedQueryStore.getState().upsert({
    id: SINK_ID,
    handle: "obliquesink",
    label: "oblique",
    producer: {
      kind: "sink",
      text: "oblique",
      threshold01: 0.35,
      limit: 50,
      scope: "attached-scene",
    },
  });
  upsertQueryAction({
    queryId: SINK_ID,
    action: "attract",
    enabled: true,
    origin: "user",
    params: { position: { ...position } },
  });
};

const storedSinkPosition = (): Vector3Like => {
  const binding = selectActionBindings(useNamedQueryStore.getState().queries).find(
    (b) => b.queryId === SINK_ID && b.action === "attract",
  );
  return binding?.params?.position as Vector3Like;
};

/** Yields a real macrotask boundary (the primitive React's scheduler uses to flush
 *  passive effects) so the two setProjectionFrame writes land on different ticks. */
const asyncGap = () =>
  new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      setTimeout(resolve, 0);
    };
    channel.port2.postMessage(undefined);
  });

describe("useSinkFrameProjection — PF5 two-step frame commit (regression)", () => {
  beforeEach(() => {
    useSimulationConfigStore.getState().setProjectionFrame(null);
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  afterEach(() => {
    useSimulationConfigStore.getState().setProjectionFrame(null);
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  it("flattens the sink onto the SETTLED oblique camera frame, not the provisional WORLD_XY placeholder, across an async step-1/step-2 gap", async () => {
    // A sink authored off both planes in 3D.
    const original: Vector3Like = { x: 120, y: 40, z: 80 };
    seedSinkAt(original);

    // The settled camera frame: an oblique plane with normal ≈ (0.707, 0, 0.707).
    const oblique = projectionFrameFromView({ x: 1, y: 0, z: 1 }, { x: 0, y: 0, z: 0 });
    const obliqueNormal = planeNormalFromQuaternion(oblique.quaternion);
    const expected = projectPointOntoPlane(original, obliqueNormal, oblique.origin);

    const { unmount } = renderHook(() => useSinkFrameProjection());

    // Step 1: provisional WORLD_XY, set synchronously from the toggle.
    act(() => {
      useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    });

    // A real tick elapses (React would be flushing its passive effects here).
    await act(async () => {
      await asyncGap();
    });

    // Step 2: the real camera-captured (oblique) frame, on a later tick.
    act(() => {
      useSimulationConfigStore.getState().setProjectionFrame(oblique);
    });

    // Let any deferred work settle before asserting.
    await act(async () => {
      await asyncGap();
    });

    const stored = storedSinkPosition();

    // Projected from the ORIGINAL position onto the OBLIQUE plane, exactly once
    // (no double projection through WORLD_XY).
    expect(stored.x).toBeCloseTo(expected.x, 4);
    expect(stored.y).toBeCloseTo(expected.y, 4);
    expect(stored.z).toBeCloseTo(expected.z, 4);

    // On the oblique plane…
    expect(
      signedPlaneDistance(stored.x, stored.y, stored.z, obliqueNormal, oblique.origin),
    ).toBeCloseTo(0, 4);
    // …and NOT flattened onto WORLD_XY (which would have zeroed z).
    expect(Math.abs(stored.z)).toBeGreaterThan(1);

    unmount();
  });

  it("world-XY frame leaves an in-plane (z=0) sink exactly where it is", async () => {
    const original: Vector3Like = { x: 55, y: -12, z: 0 };
    seedSinkAt(original);

    const { unmount } = renderHook(() => useSinkFrameProjection());
    act(() => {
      useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    });
    await act(async () => {
      await asyncGap();
    });

    expect(storedSinkPosition()).toEqual(original);
    unmount();
  });

  it("does not project on 3D re-entry (PF-R4: no depth restore)", async () => {
    const original: Vector3Like = { x: 10, y: 20, z: 30 };
    seedSinkAt(original);

    const { unmount } = renderHook(() => useSinkFrameProjection());

    // Enter 2D (world-XY flattens z→0), then leave to 3D.
    act(() => {
      useSimulationConfigStore.getState().setProjectionFrame(WORLD_XY_FRAME);
    });
    await act(async () => {
      await asyncGap();
    });
    act(() => {
      useSimulationConfigStore.getState().setProjectionFrame(null);
    });
    await act(async () => {
      await asyncGap();
    });

    // Flattened while 2D, and not restored to z=30 on 3D re-entry.
    const stored = storedSinkPosition();
    expect(stored.x).toBeCloseTo(10, 4);
    expect(stored.y).toBeCloseTo(20, 4);
    expect(stored.z).toBeCloseTo(0, 4);

    unmount();
  });
});
