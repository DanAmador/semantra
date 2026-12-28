// packages/web/src/shared/host/browserStorage.ts
import type { HostStorage } from "./hostPort";

/** Looked up at each call, never at import: a browser may refuse it, and then only that call throws. */
const store = (): Storage => localStorage;

/**
 * The browser host's storage, and the one place that names localStorage. Inside Obsidian the same
 * store is shared by every vault and plugin, so there it is only read, to take over what an older
 * Semantra kept (`vaultStorage.ts`). No app imports here: the Obsidian plugin imports this file.
 */
export const browserStorage: HostStorage = {
  get: (key) => store().getItem(key),
  set: (key, value) => store().setItem(key, value),
  remove: (key) => store().removeItem(key),
  keys: () => Object.keys(store()),
};
