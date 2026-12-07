/**
 * Whether the user has asked the OS/browser for reduced motion
 * (`prefers-reduced-motion: reduce`). Camera-focus transitions
 * (`CameraFocusHandler`) check this to jump to the target instead of easing.
 * Environments without `matchMedia` (SSR, older/mocked test setups) are treated
 * as "no preference" — motion stays allowed rather than failing closed.
 */
export const prefersReducedMotion = (): boolean => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
};
