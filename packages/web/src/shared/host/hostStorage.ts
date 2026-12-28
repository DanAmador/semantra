// packages/web/src/shared/host/hostStorage.ts
import type { StoreApi } from "zustand";
import { createJSONStorage, type StateStorage } from "zustand/middleware";

import { browserStorage } from "./browserStorage";
import type { HostStorage } from "./hostPort";

/**
 * What the app keeps between starts, in the storage of the host it runs in. The stores are made when
 * the app's code loads, which inside Obsidian is before there is a host: until `setHost` they read
 * nothing and write nowhere, then each one reads what the vault keeps. Imports no host on purpose:
 * the browser host reads the theme store, and the theme store reads this.
 */
const nowhere: HostStorage = { get: () => null, set: () => undefined, remove: () => undefined, keys: () => [] };

let current: HostStorage = __SEMANTRA_EMBEDDED__ ? nowhere : browserStorage;

interface SavedStateReader {
  /** Drop what came from the storage before: it is another vault's. */
  forget?: () => void;
  /** Read again, from the storage the app has now. */
  read: () => void;
}

const readers = new Set<SavedStateReader>();

/** For state read once and then held in memory: told when the app moves to another storage. */
export const onStorageMoved = (reader: SavedStateReader): void => {
  readers.add(reader);
};

/** Only `setHost` calls this. The same storage again changes nothing. */
export const moveStorageTo = (host: { storage: HostStorage }): void => {
  if (host.storage === current) return;
  // Forgetting writes a store's defaults: nowhere, so it never lands in either vault.
  current = nowhere;
  for (const reader of readers) reader.forget?.();
  current = host.storage;
  for (const reader of readers) reader.read();
};

/** A storage that refuses (blocked site data, a full disk) keeps nothing past this page, and never throws. */
const forgiving = (storage: () => HostStorage) =>
  ({
    getItem: (key: string): string | null => {
      try {
        return storage().get(key);
      } catch {
        return null;
      }
    },
    setItem: (key: string, value: string): void => {
      try {
        storage().set(key, value);
      } catch {
        // Not kept past this page.
      }
    },
    removeItem: (key: string): void => {
      try {
        storage().remove(key);
      } catch {
        // Nothing to remove.
      }
    },
  }) satisfies StateStorage;

/** The app's own small storage: the browser's in a tab, the vault's inside Obsidian. */
export const savedState = forgiving(() => current);

/** Sign-in tokens: the website's only. No edition of the plugin signs anyone in, so there it is empty. */
export const websiteStorage = forgiving(() => (__SEMANTRA_EMBEDDED__ ? nowhere : browserStorage));

/** The `storage` of a zustand `persist` store. Pair it with {@link followStorage}. */
export const savedJson = <S>() => createJSONStorage<S>(() => savedState);

/** Makes a `persist` store read its vault's saved state once the host is there. */
export const followStorage = <T>(store: StoreApi<T> & { persist: { rehydrate: () => Promise<void> | void } }): void =>
  onStorageMoved({
    forget: () => store.setState(store.getInitialState(), true),
    read: () => void store.persist.rehydrate(),
  });
