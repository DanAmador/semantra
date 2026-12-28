/**
 * Recovery for a page that outlived its build.
 *
 * Every route page, connector tab and the tour are lazy chunks with content-hashed
 * names. A deploy (or the watcher preview's rebuild, every few seconds while code
 * changes) replaces those files, so an open tab that was loaded from the older
 * build 404s on the next chunk it needs, and React shows the error fallback. The
 * old module graph cannot be patched in place and `React.lazy` never retries a
 * failed import, so the only fix is a full reload onto the new build.
 *
 * Vite dispatches `vite:preloadError` on `window` for every failed dynamic import
 * (the chunk itself or one of its preloaded deps). We listen for it, wait until the
 * server serves the app again (a rebuild briefly leaves it missing), and reload once.
 * A reload within {@link STALE_BUILD_RELOAD_COOLDOWN_MS} of the previous one is
 * skipped, so a genuinely broken build shows the error screen instead of looping.
 */

import { sendRequest } from "@/shared/api/network";
import { setTimeout } from "@/shared/lib/timers";

export const STALE_BUILD_RELOAD_KEY = "semantra:stale-build-reload-at";
export const STALE_BUILD_RELOAD_COOLDOWN_MS = 10_000;
// The error fallback commits, then the very first probe can come back almost instantly
// (the server was already serving the new build the whole time), reloading before anyone
// has had a chance to read the screen. Pad only that first, no-wait success by this much;
// a success after one or more PROBE_INTERVAL_MS waits already gave the screen that long
// or more, so it is not padded again.
export const STALE_BUILD_MIN_DISPLAY_MS = 2_000;
const PROBE_INTERVAL_MS = 1_000;
const MAX_PROBES = 30;

// Chrome, Firefox and Safari word a failed dynamic import differently; the last one
// is Vite's preload helper failing on a chunk's stylesheet. That phrase is also what
// Vite says when an ad blocker or a flaky network blocks one CSS request unrelated to
// a stale build, in which case a reload won't help. It stays in the list because a
// stale chunk's stylesheet hitting this exact path is the common case, and the cost of
// the rare false positive is bounded to one avoidable reload (or, with the cooldown
// below, one and then the fallback screen) rather than a wrong diagnosis on screen.
const STALE_BUILD_MESSAGE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** True when an error means a lazy chunk from this page's build is no longer on the server. */
export const isStaleBuildError = (error: unknown): boolean =>
  error instanceof Error && STALE_BUILD_MESSAGE.test(error.message);

export type StaleBuildRecovery = "reloaded" | "cooldown" | "unavailable";

/** Reads or writes one opaque marker; used for the `history.state` cooldown fallback. */
export interface StaleBuildStateSlot {
  read: () => unknown;
  write: (state: unknown) => void;
}

export interface StaleBuildRecoveryDeps {
  /** Resolves true once the server answers for the app's entry page again. */
  appIsServed: () => Promise<boolean>;
  reload: () => void;
  wait: (ms: number) => Promise<void>;
  now: () => number;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  /**
   * Fallback for the reload-loop guard when `storage` throws (private-mode or
   * blocked-storage browsers). `window.location.reload()` keeps the current history
   * entry (it is a reload, not a navigation), so a marker written to `history.state`
   * survives it even when `sessionStorage` is blocked or wiped. Read and write each
   * fail independently and are swallowed the same way storage failures are; when both
   * this and `storage` are unavailable the cooldown cannot be remembered across a
   * reload and the guard is lost for that one cycle, same as before this fallback.
   */
  historyState: StaleBuildStateSlot | null;
}

const readMarker = (read: () => string | null | undefined): number | null => {
  try {
    const raw = read();
    const at = raw == null ? Number.NaN : Number(raw);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
};

const readLastReload = (deps: Pick<StaleBuildRecoveryDeps, "storage" | "historyState">): number | null => {
  const fromStorage = readMarker(() => deps.storage?.getItem(STALE_BUILD_RELOAD_KEY));
  if (fromStorage !== null) return fromStorage;
  return readMarker(() => {
    const state = deps.historyState?.read();
    const value = state && typeof state === "object" ? (state as Record<string, unknown>)[STALE_BUILD_RELOAD_KEY] : null;
    return value == null ? null : String(value);
  });
};

const writeLastReload = (deps: Pick<StaleBuildRecoveryDeps, "storage" | "historyState">, at: number): void => {
  try {
    deps.storage?.setItem(STALE_BUILD_RELOAD_KEY, String(at));
  } catch {
    // Storage blocked (private window): fall through to the history-state fallback below,
    // which does not depend on the Storage API at all.
  }
  try {
    const existing = deps.historyState?.read();
    const base = existing && typeof existing === "object" ? (existing as Record<string, unknown>) : {};
    deps.historyState?.write({ ...base, [STALE_BUILD_RELOAD_KEY]: at });
  } catch {
    // History API unavailable too: the reload still happens, only the loop guard is
    // lost for this cycle (same tradeoff as when storage alone was unavailable).
  }
};

const browserDeps = (): StaleBuildRecoveryDeps => ({
  appIsServed: async () => {
    const response = await sendRequest(import.meta.env.BASE_URL, { method: "HEAD", cache: "no-store" });
    return response.ok;
  },
  reload: () => window.location.reload(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  storage: (() => {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  })(),
  historyState: (() => {
    try {
      return {
        read: () => window.history.state as unknown,
        write: (state: unknown) => window.history.replaceState(state, ""),
      };
    } catch {
      return null;
    }
  })(),
});

const probe = async (deps: StaleBuildRecoveryDeps): Promise<boolean> => {
  try {
    return await deps.appIsServed();
  } catch {
    return false;
  }
};

const runRecovery = async (deps: StaleBuildRecoveryDeps): Promise<StaleBuildRecovery> => {
  const last = readLastReload(deps);
  if (last !== null && deps.now() - last < STALE_BUILD_RELOAD_COOLDOWN_MS) return "cooldown";

  for (let attempt = 0; attempt < MAX_PROBES; attempt++) {
    if (attempt > 0) await deps.wait(PROBE_INTERVAL_MS);
    if (await probe(deps)) {
      // Only the first, no-wait success needs padding: any later attempt already spent
      // at least one PROBE_INTERVAL_MS on screen via the wait above.
      if (attempt === 0) await deps.wait(STALE_BUILD_MIN_DISPLAY_MS);
      writeLastReload(deps, deps.now());
      deps.reload();
      return "reloaded";
    }
  }
  return "unavailable";
};

let inFlight: Promise<StaleBuildRecovery> | null = null;

/**
 * Reload onto the current build once the server serves it. Failures that arrive
 * together (a page chunk and its deps) share one recovery.
 */
export const recoverFromStaleBuild = (
  deps: StaleBuildRecoveryDeps = browserDeps(),
): Promise<StaleBuildRecovery> => {
  inFlight ??= runRecovery(deps).finally(() => {
    inFlight = null;
  });
  return inFlight;
};

/**
 * Start a recovery on every failed dynamic import. The event is not cancelled, so
 * the error still reaches the nearest error boundary, which explains the reload.
 * Returns an uninstall function.
 */
export const installStaleBuildRecovery = (
  target: EventTarget = window,
  recover: () => Promise<StaleBuildRecovery> = recoverFromStaleBuild,
): (() => void) => {
  const onPreloadError = () => {
    void recover();
  };
  target.addEventListener("vite:preloadError", onPreloadError);
  return () => target.removeEventListener("vite:preloadError", onPreloadError);
};
