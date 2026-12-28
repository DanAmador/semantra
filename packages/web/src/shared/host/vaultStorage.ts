// packages/web/src/shared/host/vaultStorage.ts
import type { HostStorage } from "./hostPort";

/** A host's own store for one vault: Obsidian's `loadLocalStorage` and `saveLocalStorage` (null clears). */
export interface VaultStore {
  load(key: string): unknown;
  save(key: string, value: unknown): void;
}

/** Where the vault keeps the list of Semantra's keys, since the host cannot list them. */
export const VAULT_KEYS_KEY = "semantra.storage-keys";

/**
 * A storage of the vault's own. An older Semantra kept these values once for all vaults, in `shared`:
 * the first time a key is read here, a value found there is copied in and the shared one is left for
 * the other vaults. A key in the list was read or written here before, so it is never copied again,
 * not even once it is removed.
 */
export const createVaultStorage = (vault: VaultStore, shared: Pick<HostStorage, "get">): HostStorage => {
  const own = (key: string): string | null => {
    const value = vault.load(key);
    return typeof value === "string" ? value : null;
  };
  const listed = (): string[] => {
    const list = vault.load(VAULT_KEYS_KEY);
    return Array.isArray(list) ? list.filter((key): key is string => typeof key === "string") : [];
  };
  const list = (key: string) => {
    const keys = listed();
    if (!keys.includes(key)) vault.save(VAULT_KEYS_KEY, [...keys, key]);
  };
  const oldShared = (key: string): string | null => {
    try {
      return shared.get(key);
    } catch {
      return null;
    }
  };
  return {
    get: (key) => {
      const kept = own(key);
      if (kept !== null || listed().includes(key)) return kept;
      const old = oldShared(key);
      if (old !== null) vault.save(key, old);
      // Obsidian says nothing when its store is full: only a copy that landed counts as taken over.
      if (own(key) === old) list(key);
      return old;
    },
    set: (key, value) => {
      list(key);
      vault.save(key, value);
    },
    remove: (key) => {
      list(key);
      vault.save(key, null);
    },
    keys: () => listed().filter((key) => own(key) !== null),
  };
};
