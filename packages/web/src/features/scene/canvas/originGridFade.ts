/**
 * The origin grid's fade curve (M7, `.scratch/launch/audit/graph-ux-audit.md`):
 * the grid reads as an origin marker while the scene is empty, but competes
 * with the graph once nodes exist, so it eases out on the first node and back
 * in if the scene empties again.
 *
 * Kept as a pure function (not a hook) so the curve is unit-testable without
 * mounting the R3F tree; `CanvasElements.tsx` drives it from `useFrame` and
 * writes the result straight onto the grid material's uniforms, never through
 * a React prop (see the comment at its call site for why).
 */

/** How long the fade takes, in seconds. */
export const ORIGIN_GRID_FADE_DURATION_S = 0.4;

/**
 * Next fade value (1 = fully shown, 0 = fully faded), given the current value,
 * whether the scene currently has any nodes, the elapsed time since the last
 * frame, and whether the viewer asked for reduced motion.
 *
 * Reduced motion snaps straight to the target instead of easing (no
 * animation, just switch, per the brief). Otherwise the value moves toward
 * the target at a constant rate sized so a full 0→1 or 1→0 sweep takes
 * `ORIGIN_GRID_FADE_DURATION_S`, and never overshoots it.
 */
export const resolveOriginGridFade = (
  current: number,
  hasNodes: boolean,
  deltaSeconds: number,
  reducedMotion: boolean,
): number => {
  const target = hasNodes ? 0 : 1;
  if (reducedMotion || current === target) return target;
  const step = deltaSeconds / ORIGIN_GRID_FADE_DURATION_S;
  return current < target ? Math.min(target, current + step) : Math.max(target, current - step);
};
