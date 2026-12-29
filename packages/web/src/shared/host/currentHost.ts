// packages/web/src/shared/host/currentHost.ts
import { useSyncExternalStore } from "react";

import { browserHost } from "./browserHost";
import type { HostPort, HostValue } from "./hostPort";
import { moveStorageTo } from "./hostStorage";

import { sendRequestsThrough } from "@/shared/api/network";

/**
 * Every host set and not yet undone, newest last. The app's host is the newest one, the browser
 * when there is none. An undo takes out its own entry wherever it sits, so two mounts that overlap
 * can unmount in either order and the one left standing keeps its host (F1).
 */
const stack: { host: HostPort }[] = [];
let current: HostPort = browserHost;

export const getHost = (): HostPort => current;

/** Make `host` the app's host; returns the undo (safe to call twice, and in any order). */
export const setHost = (host: HostPort): (() => void) => {
  const entry = { host };
  stack.push(entry);
  current = host;
  moveStorageTo(host);
  sendRequestsThrough(host);
  return () => {
    const at = stack.indexOf(entry);
    if (at === -1) return;
    stack.splice(at, 1);
    current = stack.at(-1)?.host ?? browserHost;
    sendRequestsThrough(current);
    // The plugin has no browser storage to go back to: a save that lands after the unmount is still the vault's.
    if (stack.length > 0 || !__SEMANTRA_EMBEDDED__) moveStorageTo(current);
  };
};

/** Semantra runs inside another app (Obsidian), not in a tab of its own. */
export const isEmbedded = (): boolean => current.kind !== "browser";

export const useHostValue = <T>(value: HostValue<T>): T => useSyncExternalStore(value.subscribe, value.get, value.get);
