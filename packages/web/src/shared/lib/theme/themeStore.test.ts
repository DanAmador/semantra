// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  THEME_ATTRIBUTE,
  THEME_STORAGE_KEY,
  browserEnvironment,
  createThemeStore,
  resolveTheme,
  type ThemeEnvironment,
} from "./themeStore";

/** A controllable `prefers-color-scheme: dark` query, like the browser's. */
const fakeOsScheme = (initiallyDark: boolean) => {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const query = {
    matches: initiallyDark,
    addEventListener: (_type: "change", listener: (event: { matches: boolean }) => void) => listeners.add(listener),
    removeEventListener: (_type: "change", listener: (event: { matches: boolean }) => void) =>
      listeners.delete(listener),
  };
  return {
    matchMedia: () => query,
    setDark(next: boolean) {
      query.matches = next;
      listeners.forEach((listener) => listener({ matches: next }));
    },
    listenerCount: () => listeners.size,
  };
};

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  };
};

const throwingStorage = {
  getItem: () => {
    throw new Error("SecurityError: storage is disabled");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {
    throw new Error("SecurityError: storage is disabled");
  },
};

const env = (overrides: Partial<ThemeEnvironment>): ThemeEnvironment => ({
  getStorage: () => null,
  matchMedia: null,
  root: document.documentElement,
  ...overrides,
});

afterEach(() => {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
});

describe("resolveTheme", () => {
  it("follows the OS unless the viewer chose a theme", () => {
    expect(resolveTheme("system", "dark")).toBe("dark");
    expect(resolveTheme("system", "light")).toBe("light");
    expect(resolveTheme("light", "dark")).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
  });
});

describe("theme store", () => {
  it("follows the OS by default and sets data-theme on <html>", () => {
    const os = fakeOsScheme(true);
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => memoryStorage() }));
    expect(store.getState().preference).toBe("system");
    expect(store.getState().theme).toBe("dark");
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe("dark");
  });

  it("follows the OS live while the viewer has not chosen", () => {
    const os = fakeOsScheme(false);
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => memoryStorage() }));
    expect(store.getState().theme).toBe("light");
    os.setDark(true);
    expect(store.getState().theme).toBe("dark");
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe("dark");
    os.setDark(false);
    expect(store.getState().theme).toBe("light");
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe("light");
  });

  it("an explicit choice overrides the OS, persists, and survives an OS change", () => {
    const os = fakeOsScheme(false);
    const storage = memoryStorage();
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => storage }));

    store.getState().toggleTheme();
    expect(store.getState().preference).toBe("dark");
    expect(store.getState().theme).toBe("dark");
    expect(storage.data.get(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe("dark");

    os.setDark(false);
    expect(store.getState().theme).toBe("dark");

    store.getState().toggleTheme();
    expect(store.getState().theme).toBe("light");
    expect(storage.data.get(THEME_STORAGE_KEY)).toBe("light");
  });

  it("restores a remembered choice on load, whatever the OS says", () => {
    const os = fakeOsScheme(true);
    const storage = memoryStorage({ [THEME_STORAGE_KEY]: "light" });
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => storage }));
    expect(store.getState().preference).toBe("light");
    expect(store.getState().theme).toBe("light");
  });

  it("ignores a stored value it does not know", () => {
    const os = fakeOsScheme(true);
    const storage = memoryStorage({ [THEME_STORAGE_KEY]: "neon" });
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => storage }));
    expect(store.getState().preference).toBe("system");
    expect(store.getState().theme).toBe("dark");
  });

  it("going back to follow the OS forgets the stored choice", () => {
    const os = fakeOsScheme(true);
    const storage = memoryStorage({ [THEME_STORAGE_KEY]: "light" });
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => storage }));
    store.getState().setPreference("system");
    expect(store.getState().theme).toBe("dark");
    expect(storage.data.has(THEME_STORAGE_KEY)).toBe(false);
  });

  it("survives a localStorage that throws on every access", () => {
    const os = fakeOsScheme(false);
    const store = createThemeStore(env({ matchMedia: os.matchMedia, getStorage: () => throwingStorage }));
    expect(store.getState().theme).toBe("light");
    expect(() => store.getState().toggleTheme()).not.toThrow();
    // The choice still applies for this visit, it just is not remembered.
    expect(store.getState().theme).toBe("dark");
    expect(() => store.getState().setPreference("system")).not.toThrow();
  });

  it("survives a storage getter that throws (blocked site data)", () => {
    const store = createThemeStore(
      env({
        getStorage: () => {
          throw new Error("SecurityError");
        },
      }),
    );
    expect(store.getState().theme).toBe("light");
    expect(() => store.getState().toggleTheme()).not.toThrow();
    expect(store.getState().theme).toBe("dark");
  });

  it("defaults to light with no matchMedia and no storage", () => {
    const store = createThemeStore(env({}));
    expect(store.getState().theme).toBe("light");
    expect(document.documentElement.getAttribute(THEME_ATTRIBUTE)).toBe("light");
  });

  it("supports the legacy addListener-only MediaQueryList", () => {
    let listener: ((event: { matches: boolean }) => void) | null = null;
    const query = {
      matches: false,
      addListener: (next: (event: { matches: boolean }) => void) => {
        listener = next;
      },
      removeListener: () => {
        listener = null;
      },
    };
    const store = createThemeStore(env({ matchMedia: () => query as unknown as MediaQueryList }));
    query.matches = true;
    listener!({ matches: true });
    expect(store.getState().theme).toBe("dark");
  });

  // F23: embedded, the host owns the theme: no OS-scheme listener to outlive the plugin, no <html>.
  it("listens to no OS scheme and touches no <html> inside another app", () => {
    const embedded = browserEnvironment(true);
    expect(embedded.matchMedia).toBeNull();
    expect(embedded.root).toBeNull();
    expect(browserEnvironment(false).root).toBe(document.documentElement);
  });
});
