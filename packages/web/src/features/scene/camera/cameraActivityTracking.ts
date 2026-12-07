import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * How long `cameraControlsActive` stays raised after the last camera-controls
 * `update`: an event stream with no end event, so the end is a quiet spell.
 */
export const CAMERA_ACTIVE_HOLD_MS = 140;

type ActivityEventType = "controlstart" | "controlend" | "update";

interface ActivityEmitter {
  addEventListener: (type: ActivityEventType, listener: () => void) => void;
  removeEventListener: (type: ActivityEventType, listener: () => void) => void;
}

/**
 * Keeps `cameraControlsStore.cameraControlsActive` in step with the camera
 * (`CameraProvider.tsx` mounts it): raised while the person holds a drag, and
 * for `CAMERA_ACTIVE_HOLD_MS` after every `update` the camera makes, which a
 * programmatic transition makes too (a Fit, a fly-to, the view cube). While
 * it is raised the Scene refuses hover, selection, node drags and the context
 * menu (`createInteractionHandlers`' `canInteract`).
 *
 * Two kinds of the camera's own movement do not raise it, because they keep
 * going for seconds under a Scene the person is free to use: Follow graph
 * ("nudge" mode), and the camera following a graph that has just arrived
 * while its layout settles (#206, `followingArrival`). A drag by the person
 * raises it in every mode.
 */
export const attachCameraActivityTrackingToStore = (controls: ActivityEmitter): (() => void) => {
  let userControlling = false;
  let holdTimer: TimerHandle | null = null;
  const store = () => useCameraControlsStore.getState();

  const clearHold = () => {
    if (holdTimer !== null) cancelScheduled(holdTimer);
    holdTimer = null;
  };

  const onUpdate = () => {
    const { cameraMode, followingArrival } = store();
    if (!userControlling && (cameraMode === "nudge" || followingArrival)) return;
    store().setCameraControlsActive(true);
    clearHold();
    holdTimer = schedule(() => {
      holdTimer = null;
      if (!userControlling) store().setCameraControlsActive(false);
    }, CAMERA_ACTIVE_HOLD_MS);
  };

  const onControlStart = () => {
    userControlling = true;
    store().setCameraControlsActive(true);
  };

  const onControlEnd = () => {
    userControlling = false;
    store().setCameraControlsActive(false);
  };

  controls.addEventListener("controlend", onControlEnd);
  controls.addEventListener("update", onUpdate);
  controls.addEventListener("controlstart", onControlStart);

  return () => {
    controls.removeEventListener("controlstart", onControlStart);
    controls.removeEventListener("controlend", onControlEnd);
    controls.removeEventListener("update", onUpdate);
    clearHold();
    store().setCameraControlsActive(false);
  };
};
