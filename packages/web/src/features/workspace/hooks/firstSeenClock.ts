/**
 * "First-seen clock" helpers shared by the job hooks. Backend/derived jobs carry
 * no start timestamp, so elapsed time is measured from the first render that
 * observed the job, stamped into a module-level `Map` owned by each hook.
 */

/** Return the existing stamp for `key`, or stamp `Date.now()` and return it. */
export const stampFirstSeen = (clock: Map<string, number>, key: string): number => {
  const existing = clock.get(key);
  if (existing !== undefined) return existing;
  const now = Date.now();
  clock.set(key, now);
  return now;
};

/** Drop any stamps whose key is no longer in `liveKeys`. */
export const pruneUnseen = (
  clock: Map<string, number>,
  liveKeys: ReadonlySet<string>,
): void => {
  for (const key of clock.keys()) {
    if (!liveKeys.has(key)) clock.delete(key);
  }
};
