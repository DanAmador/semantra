import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

interface CameraLockToken {
  reason: string;
  acquire: () => void;
  release: () => void;
  isHeld: () => boolean;
}

export const createCameraLockToken = (reason: string): CameraLockToken => {
  let held = false;

  return {
    reason,
    acquire: () => {
      if (held) return;
      useCameraControlsStore.getState().requestCameraLock(reason);
      held = true;
    },
    release: () => {
      if (!held) return;
      useCameraControlsStore.getState().releaseCameraLock(reason);
      held = false;
    },
    isHeld: () => held,
  };
};
