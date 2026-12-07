/**
 * Commit funnel: queries fetch in parallel but brain commits must apply one at a time
 * through this serial promise chain, keeping topology mutations strictly ordered so
 * `assertTopologyVersionSynced` never trips. A throwing commit doesn't break the chain.
 */
let commitChain: Promise<void> = Promise.resolve();

export const funnelCommit = async <T>(commit: () => T | Promise<T>): Promise<T> => {
  const run = commitChain.then(() => commit());
  commitChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
};
