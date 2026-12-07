/** FNV-1a hash of `salt:id` mapped to [0, 1), so the same node id always seeds
 *  identically and expand/collapse replays to the same layout. */
export const hash01 = (value: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 0x100000000;
};

/** Deterministic value in [min, max). */
export const hashRange = (
  id: string,
  salt: string,
  min: number,
  max: number,
): number => min + (max - min) * hash01(`${salt}:${id}`);

/** Deterministic value in [-amplitude/2, +amplitude/2). */
export const hashCentered = (id: string, salt: string, amplitude: number): number =>
  (hash01(`${salt}:${id}`) - 0.5) * amplitude;
