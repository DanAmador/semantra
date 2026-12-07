import { usePreventNativeContextMenu } from "@/features/interaction/hooks";

/** Must be mounted inside the Canvas component tree. */
export const CanvasNativeMenuSuppressor = () => {
  usePreventNativeContextMenu();
  return null;
};
