import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  USER_GESTURE_COOLDOWN_MS,
  attachUserGestureTracking,
  attachUserGestureTrackingToStore,
} from "./userGestureTracking";

import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/** A minimal EventTarget-shaped emitter, matching how `camera-controls`
 * (via `CameraControlsImpl`) dispatches `controlstart`/`control`/`controlend`
 * — this is what lets these tests drive the REAL signal path (dispatching
 * the actual event types the library fires) rather than poking a boolean. */
class FakeControls {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: () => void) {
    (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(listener);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

const makeCallbacks = () => ({
  onActiveChange: vi.fn(),
  onGestureStart: vi.fn(),
  onCameraMoved: vi.fn(),
});

describe("attachUserGestureTracking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("is inactive until a gesture starts", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    expect(callbacks.onActiveChange).not.toHaveBeenCalled();
    expect(callbacks.onGestureStart).not.toHaveBeenCalled();
  });

  it("goes active on controlstart (drag orbit/pan/dolly) and inactive on controlend", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    controls.dispatch("controlstart");
    expect(callbacks.onActiveChange).toHaveBeenLastCalledWith(true);

    controls.dispatch("controlend");
    expect(callbacks.onActiveChange).toHaveBeenLastCalledWith(false);
  });

  it("does not call onActiveChange redundantly for the same state", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    controls.dispatch("controlstart");
    controls.dispatch("controlstart"); // camera-controls could fire this more than once
    expect(callbacks.onActiveChange).toHaveBeenCalledTimes(1);
  });

  it("goes active on a bare 'control' event (wheel dolly/zoom never fires controlstart/controlend)", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    controls.dispatch("control");
    expect(callbacks.onActiveChange).toHaveBeenLastCalledWith(true);
  });

  it("goes inactive after the cooldown once 'control' events stop arriving (wheel, unbracketed)", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    controls.dispatch("control");
    callbacks.onActiveChange.mockClear();
    vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
    expect(callbacks.onActiveChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(20);
    expect(callbacks.onActiveChange).toHaveBeenLastCalledWith(false);
  });

  it("stays active across a sustained scroll (repeated 'control' events resetting the cooldown)", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    controls.dispatch("control");
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
      controls.dispatch("control");
    }
    callbacks.onActiveChange.mockClear();
    vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
    expect(callbacks.onActiveChange).not.toHaveBeenCalled();
  });

  it("controlend clears a pending cooldown immediately rather than waiting it out", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    // A drag fires 'control' on every pointermove, then 'controlend' on release.
    controls.dispatch("controlstart");
    controls.dispatch("control");
    callbacks.onActiveChange.mockClear();
    controls.dispatch("controlend");

    expect(callbacks.onActiveChange).toHaveBeenCalledTimes(1);
    expect(callbacks.onActiveChange).toHaveBeenLastCalledWith(false);
  });

  it("a fresh controlstart after a wheel cooldown began still reports active immediately", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    attachUserGestureTracking(controls, callbacks);

    controls.dispatch("control"); // wheel tick, cooldown armed
    vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
    callbacks.onActiveChange.mockClear();

    controls.dispatch("controlstart");
    expect(callbacks.onActiveChange).not.toHaveBeenCalled(); // already active, no redundant call

    vi.advanceTimersByTime(20); // past when the wheel cooldown would have fired
    expect(callbacks.onActiveChange).not.toHaveBeenCalled(); // controlstart cancelled it
  });

  it("cleanup removes all listeners and cancels a pending cooldown", () => {
    const controls = new FakeControls();
    const callbacks = makeCallbacks();
    const detach = attachUserGestureTracking(controls, callbacks);

    controls.dispatch("control");
    callbacks.onActiveChange.mockClear();
    detach();

    vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 10);
    expect(callbacks.onActiveChange).not.toHaveBeenCalled();

    controls.dispatch("controlstart");
    expect(callbacks.onActiveChange).not.toHaveBeenCalled();
  });

  describe("mid-drag pause (fix round 3 NEW important)", () => {
    it("stays active through a pause longer than the cooldown while the drag is still bracketed (button held, pointer still)", () => {
      // A real drag fires 'control' on every pointermove, so pausing with
      // the button still down (no further pointermove) must NOT let the
      // cooldown — meant only for wheel, which has no start/end signal —
      // clear `active` out from under an open drag.
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      controls.dispatch("control"); // one pointermove
      callbacks.onActiveChange.mockClear();

      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 100); // pause, well past the cooldown
      expect(callbacks.onActiveChange).not.toHaveBeenCalled(); // still active, never cooled down

      controls.dispatch("controlend");
      expect(callbacks.onActiveChange).toHaveBeenLastCalledWith(false);
    });

    it("does not arm a cooldown from 'control' events while bracketed at all", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 50);
        controls.dispatch("control");
      }
      callbacks.onActiveChange.mockClear();
      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 50);

      expect(callbacks.onActiveChange).not.toHaveBeenCalled(); // never went inactive mid-drag
    });
  });

  describe("gesture-start generation counter (fix round 3, OPEN 1(b) latch)", () => {
    it("bumps once on controlstart", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(1);
    });

    it("does NOT bump again on a 'control' event within the same bracketed drag", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      controls.dispatch("control");
      controls.dispatch("control");
      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(1);
    });

    it("bumps a SECOND time for a NEW drag after the first one ends", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      controls.dispatch("controlend");
      controls.dispatch("controlstart");

      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(2);
    });

    it("bumps once for a NEW (idle-preceded) wheel tick", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("control");
      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(1);
    });

    it("does NOT bump again for a continuing wheel scroll (still within cooldown)", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("control");
      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
      controls.dispatch("control"); // same sustained scroll
      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
      controls.dispatch("control");

      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(1);
    });

    it("bumps again for a NEW wheel gesture after the cooldown fully elapsed", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("control");
      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 10); // cooldown fully elapses
      controls.dispatch("control"); // a genuinely new scroll

      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(2);
    });

    it("bumps for controlstart even while a wheel cooldown is still pending", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("control");
      controls.dispatch("controlstart");

      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(2);
    });
  });

  describe("onCameraMoved: a gesture that actually moved the camera (#206)", () => {
    it("is not fired by a click: a press and release with no move in between", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      controls.dispatch("controlend");

      // The gesture opened (a pending frame drops itself on that), but the camera is where it was.
      expect(callbacks.onGestureStart).toHaveBeenCalledTimes(1);
      expect(callbacks.onCameraMoved).not.toHaveBeenCalled();
    });

    it("is fired once for a drag, at its first move, however long the drag runs", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      expect(callbacks.onCameraMoved).not.toHaveBeenCalled();
      controls.dispatch("control");
      controls.dispatch("control");
      controls.dispatch("control");
      controls.dispatch("controlend");

      expect(callbacks.onCameraMoved).toHaveBeenCalledTimes(1);
    });

    it("is fired again for the next drag that moves, and not for a click after it", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("controlstart");
      controls.dispatch("control");
      controls.dispatch("controlend");
      controls.dispatch("controlstart");
      controls.dispatch("controlend");
      expect(callbacks.onCameraMoved).toHaveBeenCalledTimes(1);

      controls.dispatch("controlstart");
      controls.dispatch("control");
      controls.dispatch("controlend");
      expect(callbacks.onCameraMoved).toHaveBeenCalledTimes(2);
    });

    it("is fired once per wheel zoom, not per tick", () => {
      const controls = new FakeControls();
      const callbacks = makeCallbacks();
      attachUserGestureTracking(controls, callbacks);

      controls.dispatch("control");
      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS - 10);
      controls.dispatch("control");
      expect(callbacks.onCameraMoved).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 10);
      controls.dispatch("control");
      expect(callbacks.onCameraMoved).toHaveBeenCalledTimes(2);
    });

    it("bumps the store's cameraMoveGeneration for a drag that moved, and leaves it for a click", () => {
      const controls = new FakeControls();
      const detach = attachUserGestureTrackingToStore(controls);
      const before = useCameraControlsStore.getState().cameraMoveGeneration;

      controls.dispatch("controlstart");
      controls.dispatch("controlend");
      expect(useCameraControlsStore.getState().cameraMoveGeneration).toBe(before);

      controls.dispatch("controlstart");
      controls.dispatch("control");
      controls.dispatch("controlend");
      expect(useCameraControlsStore.getState().cameraMoveGeneration).toBe(before + 1);
      detach();
    });
  });

  describe("store wiring, as CameraProvider mounts it (fix round 4)", () => {
    beforeEach(() => {
      useCameraControlsStore.setState({ isUserGestureActive: false, cameraControlsEnabled: true });
    });

    it("feeds isUserGestureActive and bumps the store's gestureGeneration from real events", () => {
      const controls = new FakeControls();
      const before = useCameraControlsStore.getState().gestureGeneration;
      const detach = attachUserGestureTrackingToStore(controls);

      controls.dispatch("controlstart");
      expect(useCameraControlsStore.getState().isUserGestureActive).toBe(true);
      expect(useCameraControlsStore.getState().gestureGeneration).toBe(before + 1);

      controls.dispatch("controlend");
      expect(useCameraControlsStore.getState().isUserGestureActive).toBe(false);
      detach();
    });

    it("keeps gestureGeneration monotonic across a tracker re-attach (CameraProvider re-attaches on every cameraMode toggle)", () => {
      // The old wiring kept the counter inside each tracker and WROTE it into
      // the store, so a fresh tracker restarted at 1 and a chain that
      // captured N before the toggle compared N against 1 afterwards. The
      // store must own the count; a tracker only asks it to bump.
      const controls = new FakeControls();
      const before = useCameraControlsStore.getState().gestureGeneration;

      const detachFirst = attachUserGestureTrackingToStore(controls);
      controls.dispatch("controlstart");
      controls.dispatch("controlend");
      controls.dispatch("controlstart");
      controls.dispatch("controlend");
      expect(useCameraControlsStore.getState().gestureGeneration).toBe(before + 2);
      detachFirst();

      const detachSecond = attachUserGestureTrackingToStore(controls);
      controls.dispatch("controlstart");
      expect(useCameraControlsStore.getState().gestureGeneration).toBe(before + 3);
      detachSecond();
    });

    it("detaching clears a still-live gesture flag (the provider unmounting mid-drag)", () => {
      const controls = new FakeControls();
      const detach = attachUserGestureTrackingToStore(controls);

      controls.dispatch("controlstart");
      detach();

      expect(useCameraControlsStore.getState().isUserGestureActive).toBe(false);
    });
  });
});
