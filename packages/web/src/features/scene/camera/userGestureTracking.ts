import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * Debounce window after the last wheel-driven `control` event before a
 * gesture is considered over. Wheel-driven dolly/zoom never fires
 * `controlstart`/`controlend` — the installed `camera-controls` library
 * documents this explicitly ("mouseButtons.wheel... does not emit
 * 'controlstart' and 'controlend'... scroll-event happens intermittently...
 * 'start' and 'end' cannot be detected") — so it's tracked via the more
 * general `control` event plus this cooldown. Never applied while a real
 * drag is bracketed (see `onControl`'s doc) — only wheel/unbracketed
 * `control` events arm it. Same order of magnitude as `CameraProvider.tsx`'s
 * existing 140ms update-debounce, for the same reason: an event stream, not
 * a start/end pair.
 */
export const USER_GESTURE_COOLDOWN_MS = 150;

type GestureEventType = "controlstart" | "control" | "controlend";

interface GestureEmitter {
  addEventListener: (type: GestureEventType, listener: () => void) => void;
  removeEventListener: (type: GestureEventType, listener: () => void) => void;
}

export interface UserGestureCallbacks {
  /**
   * Fired on every active/inactive transition (never redundantly for the
   * same state) — feeds `cameraControlsStore`'s `isUserGestureActive`, the
   * "should a pending frame wait or dispatch right now" signal.
   */
  onActiveChange: (active: boolean) => void;
  /**
   * Fired once per NEW gesture START — a drag's `controlstart`, or the
   * first wheel tick after being idle — never on a continuation event
   * within an already-open gesture.
   *
   * Feeds the latch fix round 3's OPEN 1(b) asks for
   * (`cameraControlsStore.bumpGestureGeneration`): a chain that reads the
   * live `active` boolean can still miss a gesture that happened and
   * already ENDED by the time it checks — `camera-controls` resolves a
   * transition's promise only on its next `rest` event, which can fire
   * well after a drag's `controlend`. A caller that captures the store's
   * count when it starts waiting and compares it later catches ANY gesture
   * that started in between.
   *
   * Carries no count of its own (fix round 4): the tracker is re-created on
   * every `CameraProvider` effect re-run, so a count kept here restarted at
   * 0 and broke the store's monotonicity.
   */
  onGestureStart: () => void;
  /**
   * Fired once per gesture in which the person actually moved the camera
   * (#206): the first `control` of a drag (camera-controls fires it as the
   * pointer moves, so a press and release with no move never gets one), or
   * the first tick of a wheel zoom. A click on the canvas opens a gesture
   * (`onGestureStart`, which a pending frame rightly drops itself on) but
   * leaves the camera where it was, so it is not one of these. Feeds
   * `cameraControlsStore.cameraMoveGeneration`.
   */
  onCameraMoved?: () => void;
}

/**
 * Tracks REAL user-initiated camera gestures — drag orbit/pan/dolly
 * (`controlstart`/`controlend`) and wheel-driven dolly/zoom (`control`,
 * debounced) — via `callbacks`.
 *
 * Deliberately narrower than `cameraControlsStore`'s existing
 * `cameraControlsActive` (set by `CameraProvider.tsx`'s `markActiveFromUpdate`
 * on every `update` event), which also fires for purely PROGRAMMATIC
 * transitions — this task's own auto-frames, double-click fly-to, ViewCube,
 * Fit — in the default "manual" camera mode. That made `cameraControlsActive`
 * the wrong signal for "is the user busy": a frame's own multi-second
 * animation kept it true for its own duration, so a second frame requested
 * while the first was still animating read the first one's OWN movement as
 * "the user is busy" and dropped itself. This signal only ever reflects
 * actual pointer/wheel input on the camera.
 */
export const attachUserGestureTracking = (
  controls: GestureEmitter,
  callbacks: UserGestureCallbacks
): (() => void) => {
  let active = false;
  let cooldownTimer: TimerHandle | null = null;
  // True between a drag's controlstart and controlend (fix round 3 NEW: a
  // real drag fires `control` on every pointermove, so a mid-drag PAUSE —
  // button still held, pointer motionless for longer than the cooldown —
  // must not let the wheel-only cooldown clear `active` out from under an
  // open drag).
  let dragBracketOpen = false;
  // Whether the open drag has moved the camera yet (see `onCameraMoved`).
  let dragMovedCamera = false;

  const setActive = (next: boolean) => {
    if (active === next) return;
    active = next;
    callbacks.onActiveChange(next);
  };

  const bumpGeneration = () => {
    callbacks.onGestureStart();
  };

  const clearCooldown = () => {
    if (cooldownTimer !== null) {
      cancelScheduled(cooldownTimer);
      cooldownTimer = null;
    }
  };

  const armCooldown = () => {
    clearCooldown();
    cooldownTimer = schedule(() => {
      cooldownTimer = null;
      setActive(false);
    }, USER_GESTURE_COOLDOWN_MS);
  };

  const onControlStart = () => {
    dragBracketOpen = true;
    dragMovedCamera = false;
    bumpGeneration();
    // A fresh drag start always wins over a still-ticking wheel cooldown.
    clearCooldown();
    setActive(true);
  };

  const onControl = () => {
    if (dragBracketOpen) {
      // The SAME drag's own pointermove — already latched at controlstart.
      // Never arm/refresh a cooldown while bracketed: only controlend ends
      // an open drag.
      if (!dragMovedCamera) {
        dragMovedCamera = true;
        callbacks.onCameraMoved?.();
      }
      setActive(true);
      return;
    }
    // Unbracketed control = wheel (camera-controls never emits
    // controlstart/controlend for wheel — see the module doc). A NEW
    // gesture only if no cooldown is currently pending (we were idle); a
    // continuing scroll just refreshes the existing cooldown without
    // bumping the generation again.
    if (cooldownTimer === null) {
      bumpGeneration();
      callbacks.onCameraMoved?.();
    }
    setActive(true);
    armCooldown();
  };

  const onControlEnd = () => {
    dragBracketOpen = false;
    // A real drag end is unambiguous — clear immediately, no need to wait
    // out a cooldown meant for the "can't detect end" wheel case.
    clearCooldown();
    setActive(false);
  };

  controls.addEventListener("controlstart", onControlStart);
  controls.addEventListener("control", onControl);
  controls.addEventListener("controlend", onControlEnd);

  return () => {
    clearCooldown();
    controls.removeEventListener("controlstart", onControlStart);
    controls.removeEventListener("control", onControl);
    controls.removeEventListener("controlend", onControlEnd);
  };
};

/**
 * The production wiring (`CameraProvider.tsx`): real camera-controls events
 * into `cameraControlsStore`'s `isUserGestureActive` and
 * `bumpGestureGeneration`. Exported so tests drive the exact same path the
 * app mounts instead of re-wiring the callbacks by hand. The returned
 * detach also clears a still-live gesture flag, since a drag that is torn
 * down with the provider never gets its `controlend`.
 */
export const attachUserGestureTrackingToStore = (controls: GestureEmitter): (() => void) => {
  const store = useCameraControlsStore.getState();
  const detach = attachUserGestureTracking(controls, {
    onActiveChange: store.setUserGestureActive,
    onGestureStart: store.bumpGestureGeneration,
    onCameraMoved: store.bumpCameraMoveGeneration,
  });
  return () => {
    detach();
    useCameraControlsStore.getState().setUserGestureActive(false);
  };
};
