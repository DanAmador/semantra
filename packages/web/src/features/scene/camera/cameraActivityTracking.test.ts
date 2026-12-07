import CameraControls from "camera-controls";
import {
  Box3,
  MathUtils,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Sphere,
  Spherical,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CAMERA_ACTIVE_HOLD_MS, attachCameraActivityTrackingToStore } from "./cameraActivityTracking";

import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

// The real camera-controls, so the `update` events are the library's own
// (it fires one for every change of pose, a cut to the same pose included).
beforeAll(() => {
  const globals = globalThis as unknown as { DOMRect?: unknown };
  globals.DOMRect ??= class {
    x = 0;
    y = 0;
    width = 0;
    height = 0;
    top = 0;
    left = 0;
    right = 0;
    bottom = 0;
  };
  CameraControls.install({
    THREE: { Box3, MathUtils: { clamp: MathUtils.clamp }, Matrix4, Quaternion, Raycaster, Sphere, Spherical, Vector2, Vector3, Vector4 },
  });
});

describe("attachCameraActivityTrackingToStore", () => {
  let controls: CameraControls;
  let detach: () => void;
  const isActive = () => useCameraControlsStore.getState().cameraControlsActive;
  /** A programmatic move and the rendered frames that carry it out. */
  const moveCamera = (distance: number) => {
    void controls.dollyTo(distance, false);
    for (let frame = 0; frame < 3; frame += 1) controls.update(0.016);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    useCameraControlsStore.setState({
      cameraControlsActive: false,
      cameraControlsEnabled: true,
      cameraMode: "manual",
      followingArrival: false,
    });
    controls = new CameraControls(new PerspectiveCamera(35, 1.6, 0.1, 1e6));
    controls.update(0.016);
    detach = attachCameraActivityTrackingToStore(controls);
  });

  afterEach(() => {
    detach();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useCameraControlsStore.setState({ followingArrival: false, cameraMode: "manual" });
  });

  it("raises the flag for a programmatic move in manual mode, and lowers it once the camera is quiet", () => {
    moveCamera(800);
    expect(isActive()).toBe(true);

    vi.advanceTimersByTime(CAMERA_ACTIVE_HOLD_MS - 1);
    expect(isActive()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isActive()).toBe(false);
  });

  it("does not raise it while the camera follows a graph that has just arrived (#206)", () => {
    useCameraControlsStore.getState().setFollowingArrival(true);

    // Ten follow moves, one per 100 ms poll: before, each held the flag for
    // 140 ms, so hover, selection and node drags were refused for the whole wait.
    for (let poll = 0; poll < 10; poll += 1) {
      moveCamera(800 + poll * 50);
      expect(isActive()).toBe(false);
      vi.advanceTimersByTime(100);
    }
    expect(isActive()).toBe(false);
  });

  it("raises it again for the first move after the follow ends", () => {
    useCameraControlsStore.getState().setFollowingArrival(true);
    moveCamera(800);
    useCameraControlsStore.getState().setFollowingArrival(false);

    moveCamera(900);
    expect(isActive()).toBe(true);
  });

  it("does not raise it for Follow graph's own moves (nudge mode), as before", () => {
    useCameraControlsStore.setState({ cameraMode: "nudge" });
    moveCamera(800);
    expect(isActive()).toBe(false);
  });

  it("raises it for the person's drag in every mode, until they let go", () => {
    for (const setup of [
      () => useCameraControlsStore.setState({ cameraMode: "nudge" }),
      () => useCameraControlsStore.getState().setFollowingArrival(true),
    ]) {
      setup();
      controls.dispatchEvent({ type: "controlstart" });
      expect(isActive()).toBe(true);
      // The drag moves the camera: still the person's, whatever the mode.
      moveCamera(700);
      vi.advanceTimersByTime(CAMERA_ACTIVE_HOLD_MS * 2);
      expect(isActive()).toBe(true);

      controls.dispatchEvent({ type: "controlend" });
      expect(isActive()).toBe(false);
      useCameraControlsStore.setState({ cameraMode: "manual", followingArrival: false });
    }
  });

  it("lowers the flag and stops listening when detached", () => {
    moveCamera(800);
    expect(isActive()).toBe(true);
    detach();
    expect(isActive()).toBe(false);

    moveCamera(900);
    expect(isActive()).toBe(false);
  });
});
