/** Shared spring vocabulary for per-node PD forces (tug, semantic sink): critically
 *  damped (no overshoot), mass scaled by degree, `accel = (kp*e - kd*v) / mass`. */

/** Degree-scaled mass in [1, 3]: leaves ~1 (nimble), hubs heavier (sluggish, deliberate). */
export const massFromEdgeCount = (edgeCount: number): number => {
  const safe = Math.max(0, Number.isFinite(edgeCount) ? edgeCount : 0);
  return Math.min(3, Math.max(1, 1 + Math.log2(1 + safe) * 0.35));
};

export interface SpringGains {
  kp: number;
  kd: number;
}

/** Critical damping: kd = 2*sqrt(kp*mass) → zero overshoot by construction. */
export const criticalSpring = (kp: number, mass = 1): SpringGains => {
  const safeKp = Math.max(0, kp);
  const safeMass = Math.max(1e-6, mass);
  return { kp: safeKp, kd: 2 * Math.sqrt(safeKp * safeMass) };
};

/** Shared cap for the originAlign centroid nudge. */
export const MAX_ORIGIN_PULL = 4.0;
