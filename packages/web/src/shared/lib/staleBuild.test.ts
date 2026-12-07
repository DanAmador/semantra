import { afterEach, describe, expect, it, vi } from "vitest";

import {
  STALE_BUILD_MIN_DISPLAY_MS,
  STALE_BUILD_RELOAD_COOLDOWN_MS,
  STALE_BUILD_RELOAD_KEY,
  installStaleBuildRecovery,
  isStaleBuildError,
  recoverFromStaleBuild,
  type StaleBuildRecoveryDeps,
} from "./staleBuild";

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
};

/** Simulates `history.state`: a slot that (unlike a throwing/blocked storage) keeps
 * whatever was last written, the same way it would survive a `location.reload()`. */
const memoryHistoryState = () => {
  let current: unknown = null;
  return {
    read: () => current,
    write: (state: unknown) => void (current = state),
  };
};

const throwingStorage = () => ({
  getItem: (): string | null => {
    throw new Error("denied");
  },
  setItem: (): void => {
    throw new Error("denied");
  },
});

const makeDeps = (overrides: Partial<StaleBuildRecoveryDeps> = {}) => {
  const storage = memoryStorage();
  const deps: StaleBuildRecoveryDeps = {
    appIsServed: vi.fn(async () => true),
    reload: vi.fn(),
    wait: vi.fn(async () => {}),
    now: () => 1_000_000,
    storage,
    historyState: null,
    ...overrides,
  };
  return { deps, storage };
};

describe("isStaleBuildError", () => {
  it("recognises every browser's failed lazy-chunk message and Vite's CSS preload failure", () => {
    // Chrome, the exact error the watcher preview showed after a rebuild.
    expect(
      isStaleBuildError(
        new TypeError(
          "Failed to fetch dynamically imported module: http://localhost:4173/semantic-graph/assets/DataSourcesPage-BTpoWhB_.js",
        ),
      ),
    ).toBe(true);
    // Firefox.
    expect(isStaleBuildError(new TypeError("error loading dynamically imported module: /assets/A.js"))).toBe(true);
    // Safari.
    expect(isStaleBuildError(new TypeError("Importing a module script failed."))).toBe(true);
    // Vite's own preload helper when a chunk's stylesheet is gone.
    expect(isStaleBuildError(new Error("Unable to preload CSS for /assets/OntologyEditor-x.css"))).toBe(true);
  });

  it("leaves ordinary crashes alone", () => {
    expect(isStaleBuildError(new Error("boom"))).toBe(false);
    expect(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(false);
    expect(isStaleBuildError("Failed to fetch dynamically imported module")).toBe(false);
    expect(isStaleBuildError(undefined)).toBe(false);
    expect(isStaleBuildError(null)).toBe(false);
  });
});

describe("recoverFromStaleBuild", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reloads the page once the app is served, and remembers when it did", async () => {
    const { deps, storage } = makeDeps();

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("reloaded");

    expect(deps.reload).toHaveBeenCalledTimes(1);
    expect(storage.data.get(STALE_BUILD_RELOAD_KEY)).toBe("1000000");
  });

  it("holds the fallback screen for STALE_BUILD_MIN_DISPLAY_MS before the first automatic reload, so the message is readable before the page goes away", async () => {
    // appIsServed resolves true on the very first probe (attempt 0) — the common case the
    // reviewer flagged, where without padding the reload could fire within milliseconds.
    const { deps } = makeDeps();

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("reloaded");

    expect(deps.wait).toHaveBeenCalledWith(STALE_BUILD_MIN_DISPLAY_MS);
    // The wait must happen before the reload, not after (a wait after would still let the
    // page go away instantly from the user's point of view).
    const waitOrder = vi.mocked(deps.wait).mock.invocationCallOrder[0];
    const reloadOrder = vi.mocked(deps.reload).mock.invocationCallOrder[0];
    expect(waitOrder).toBeLessThan(reloadOrder);
  });

  it("waits while a rebuild has the app missing, then reloads when it is back", async () => {
    const served = [false, false, true];
    const { deps } = makeDeps({ appIsServed: vi.fn(async () => served.shift() ?? true) });

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("reloaded");

    // Later retries keep their existing waits: two PROBE_INTERVAL_MS waits already gave
    // the screen time on-screen, so no extra STALE_BUILD_MIN_DISPLAY_MS wait is added on
    // top for a success that only comes after one or more probe-interval waits.
    expect(deps.appIsServed).toHaveBeenCalledTimes(3);
    expect(deps.wait).toHaveBeenCalledTimes(2);
    expect(deps.wait).not.toHaveBeenCalledWith(STALE_BUILD_MIN_DISPLAY_MS);
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it("treats a failed probe (offline) as not served yet", async () => {
    const served: Array<boolean | Error> = [new Error("offline"), true];
    const { deps } = makeDeps({
      appIsServed: vi.fn(async () => {
        const next = served.shift() ?? true;
        if (next instanceof Error) throw next;
        return next;
      }),
    });

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("reloaded");
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it("gives up without reloading when the app never comes back", async () => {
    const { deps, storage } = makeDeps({ appIsServed: vi.fn(async () => false) });

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("unavailable");

    expect(deps.reload).not.toHaveBeenCalled();
    expect(storage.data.has(STALE_BUILD_RELOAD_KEY)).toBe(false);
  });

  it("does not reload again right after its own reload, so a broken build cannot loop", async () => {
    const now = 1_000_000;
    const { deps } = makeDeps({ now: () => now });
    deps.storage = memoryStorage({
      [STALE_BUILD_RELOAD_KEY]: String(now - STALE_BUILD_RELOAD_COOLDOWN_MS + 1),
    });

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("cooldown");

    expect(deps.reload).not.toHaveBeenCalled();
    expect(deps.appIsServed).not.toHaveBeenCalled();
  });

  it("reloads again once the cooldown has passed (the next rebuild)", async () => {
    const now = 1_000_000;
    const { deps } = makeDeps({ now: () => now });
    deps.storage = memoryStorage({
      [STALE_BUILD_RELOAD_KEY]: String(now - STALE_BUILD_RELOAD_COOLDOWN_MS),
    });

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("reloaded");
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it("shares one recovery between failures that arrive together", async () => {
    let release: (served: boolean) => void = () => {};
    const { deps } = makeDeps({
      appIsServed: vi.fn(() => new Promise<boolean>((resolve) => (release = resolve))),
    });

    const first = recoverFromStaleBuild(deps);
    const second = recoverFromStaleBuild(deps);
    release(true);

    await expect(Promise.all([first, second])).resolves.toEqual(["reloaded", "reloaded"]);
    expect(deps.appIsServed).toHaveBeenCalledTimes(1);
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it("still reloads when storage is unavailable (private window)", async () => {
    const { deps } = makeDeps();
    deps.storage = throwingStorage();

    await expect(recoverFromStaleBuild(deps)).resolves.toBe("reloaded");
    expect(deps.reload).toHaveBeenCalledTimes(1);
  });

  it("does NOT reload a second time when storage always throws: the history-state fallback still holds the cooldown across a simulated reload", async () => {
    // The same `historyState` slot is reused across both calls below, the way
    // `history.state` survives a real `location.reload()` even though the throwing
    // `storage` here (blocked/denied, e.g. private-mode Safari) never persists anything.
    const historyState = memoryHistoryState();
    let now = 1_000_000;

    const { deps: firstAttempt } = makeDeps({ now: () => now });
    firstAttempt.storage = throwingStorage();
    firstAttempt.historyState = historyState;

    await expect(recoverFromStaleBuild(firstAttempt)).resolves.toBe("reloaded");
    expect(firstAttempt.reload).toHaveBeenCalledTimes(1);

    // Simulate the reload landing on a fresh page load: a new failure, a new set of
    // mocks, storage still throwing, but the same history entry (and so the same
    // historyState slot) as the one the page reloaded onto.
    now += 500;
    const { deps: secondAttempt } = makeDeps({ now: () => now });
    secondAttempt.storage = throwingStorage();
    secondAttempt.historyState = historyState;

    await expect(recoverFromStaleBuild(secondAttempt)).resolves.toBe("cooldown");
    expect(secondAttempt.reload).not.toHaveBeenCalled();
    expect(secondAttempt.appIsServed).not.toHaveBeenCalled();
  });
});

describe("browserDeps (the real fetch/reload/storage wiring used in production)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("probes import.meta.env.BASE_URL with a HEAD, no-store request, then reloads through window.location", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true }) as Response);
    const reload = vi.fn();
    const sessionStorage = { getItem: vi.fn(() => null), setItem: vi.fn() };
    let historyState: unknown = null;

    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", {
      location: { reload },
      sessionStorage,
      history: {
        get state() {
          return historyState;
        },
        replaceState: vi.fn((state: unknown) => {
          historyState = state;
        }),
      },
    });

    // No deps argument: exercises `browserDeps()`, the wiring `main.tsx` and
    // `AppErrorBoundary` actually rely on, not a test double.
    await expect(recoverFromStaleBuild()).resolves.toBe("reloaded");

    expect(fetchMock).toHaveBeenCalledWith(import.meta.env.BASE_URL, {
      method: "HEAD",
      cache: "no-store",
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("installStaleBuildRecovery", () => {
  it("starts a recovery on Vite's preload error and lets the error carry on to the error boundary", () => {
    const target = new EventTarget();
    const recover = vi.fn(async () => "reloaded" as const);
    const uninstall = installStaleBuildRecovery(target, recover);

    const event = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(event);

    expect(recover).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);

    uninstall();
    target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    expect(recover).toHaveBeenCalledTimes(1);
  });
});
