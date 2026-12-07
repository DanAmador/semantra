import { useEffect, useRef } from "react";

import { prefersReducedMotion } from "@/shared/lib/motion";

// Duplicated from `shared/lib/motion.ts`: subscribing to live OS changes needs
// the `MediaQueryList` object that plain function doesn't expose, and shared/
// may not import back into features/ to add one (WCA-148) — this hook lives
// in features/ instead, next to its one consumer.
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * A ref that tracks `prefers-reduced-motion` live, not just at mount (M7 fix
 * round 1, I1: a one-shot read at mount didn't respect the OS setting
 * changing mid-session). A ref, not React state, on purpose: the one
 * consumer (`SceneOriginGrid` in `CanvasElements.tsx`) reads it inside a
 * `useFrame` loop, which doesn't need — or want — a re-render every time the
 * OS preference flips.
 *
 * A `matchMedia` query plus a `change` listener, cleaned up on unmount — the
 * repo's existing pattern for a live-updating media query, the same one the
 * report for this fix wrongly claimed didn't apply here.
 */
export const useLiveReducedMotionRef = () => {
  const reducedMotionRef = useRef(prefersReducedMotion());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(REDUCED_MOTION_QUERY);
    reducedMotionRef.current = mql.matches;
    const listener = (event: MediaQueryListEvent) => {
      reducedMotionRef.current = event.matches;
    };
    mql.addEventListener("change", listener);
    return () => mql.removeEventListener("change", listener);
  }, []);

  return reducedMotionRef;
};
