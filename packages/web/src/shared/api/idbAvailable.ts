/**
 * `true` when `IndexedDB` is present. Not memoized: callers re-check on each
 * (re)init, and tests stub/unstub `globalThis.indexedDB` between cases.
 */
export const idbAvailable = (): boolean => typeof globalThis.indexedDB !== "undefined";
