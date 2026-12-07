import type { InteractionPolicy } from "@/features/interaction/policy/InteractionPolicy";

export type CameraLockTrigger = "pointerDown" | "dragStart";

export interface CameraLockContext {
  trigger: CameraLockTrigger;
  button?: number | null;
  isCanvas?: boolean;
  isMenuOpen?: boolean;
}

export const shouldLockCamera = (
  policy: InteractionPolicy,
  context: CameraLockContext
): boolean => {
  if (policy.lockCameraOn === "never") {
    return false;
  }

  if (policy.lockCameraOn !== context.trigger) {
    return false;
  }

  if (context.isMenuOpen && policy.blockPassThroughWhenMenuOpen) {
    return true;
  }

  if (context.isCanvas && policy.allowCanvasDragPassThrough) {
    return false;
  }

  if (
    typeof context.button === "number" &&
    policy.lockCameraForButtons.length > 0 &&
    !policy.lockCameraForButtons.includes(context.button)
  ) {
    return false;
  }

  return true;
};
