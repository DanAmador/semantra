import { create, type StoreApi, type UseBoundStore } from "zustand";

import { onStorageMoved, savedState } from "@/shared/host/hostStorage";

/**
 * Light and dark mode (#131).
 *
 * The page follows the OS (`prefers-color-scheme`), live, until the viewer
 * picks Light or Dark on the Settings page (#178); that choice is remembered
 * in localStorage, and picking System there again forgets it. The active theme is written to `<html data-theme>`, which
 * the CSS tokens (`index.css`, `tailwind.config.cjs`) key off, and the scene
 * reads it through `useSceneTheme`.
 *
 * `index.html` runs a tiny inline script with the same key and attribute
 * before first paint, so the page never flashes the wrong theme; this store
 * takes over once the app loads.
 */

export type ThemeName = "light" | "dark";
export type ThemePreference = ThemeName | "system";

/** localStorage key for the viewer's explicit choice. Also read by `index.html`. */
export const THEME_STORAGE_KEY = "semantra.theme";

/** The attribute on `<html>` the CSS tokens key off. Also written by `index.html`. */
export const THEME_ATTRIBUTE = "data-theme";

export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface SchemeQuery {
  matches: boolean;
  addEventListener?: (type: "change", listener: (event: { matches: boolean }) => void) => void;
  addListener?: (listener: (event: { matches: boolean }) => void) => void;
}

/** Everything the store touches in the browser, injectable for tests. */
export interface ThemeEnvironment {
  /** May throw (blocked site data); every call is guarded. */
  getStorage: () => StorageLike | null;
  matchMedia: ((query: string) => SchemeQuery | MediaQueryList) | null;
  root: HTMLElement | null;
}

export interface ThemeState {
  /** What the viewer asked for: a theme, or follow the OS. */
  preference: ThemePreference;
  /** What the OS currently prefers. */
  systemTheme: ThemeName;
  /** The theme on screen. */
  theme: ThemeName;
  setPreference: (preference: ThemePreference) => void;
  /** Switch to the other theme and remember the choice. */
  toggleTheme: () => void;
}

export const resolveTheme = (preference: ThemePreference, systemTheme: ThemeName): ThemeName =>
  preference === "system" ? systemTheme : preference;

const isThemeName = (value: unknown): value is ThemeName => value === "light" || value === "dark";

const readStoredPreference = (env: ThemeEnvironment): ThemePreference => {
  try {
    const stored = env.getStorage()?.getItem(THEME_STORAGE_KEY);
    return isThemeName(stored) ? stored : "system";
  } catch {
    return "system";
  }
};

const writeStoredPreference = (env: ThemeEnvironment, preference: ThemePreference): void => {
  try {
    const storage = env.getStorage();
    if (!storage) return;
    if (preference === "system") storage.removeItem(THEME_STORAGE_KEY);
    else storage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Private windows and blocked site data: the choice holds for this visit only.
  }
};

const readSchemeQuery = (env: ThemeEnvironment): SchemeQuery | null => {
  try {
    return (env.matchMedia?.(DARK_SCHEME_QUERY) as SchemeQuery | undefined) ?? null;
  } catch {
    return null;
  }
};

const applyToRoot = (env: ThemeEnvironment, theme: ThemeName): void => {
  if (env.root && env.root.getAttribute(THEME_ATTRIBUTE) !== theme) {
    env.root.setAttribute(THEME_ATTRIBUTE, theme);
  }
};

/** Builds a theme store bound to `env`: reads the stored choice and the OS, then keeps `<html>` in sync. */
export const createThemeStore = (env: ThemeEnvironment): UseBoundStore<StoreApi<ThemeState>> => {
  const schemeQuery = readSchemeQuery(env);
  const initialPreference = readStoredPreference(env);
  const initialSystem: ThemeName = schemeQuery?.matches ? "dark" : "light";

  const store = create<ThemeState>((set, get) => ({
    preference: initialPreference,
    systemTheme: initialSystem,
    theme: resolveTheme(initialPreference, initialSystem),
    setPreference: (preference) => {
      writeStoredPreference(env, preference);
      set({ preference, theme: resolveTheme(preference, get().systemTheme) });
    },
    toggleTheme: () => {
      get().setPreference(get().theme === "dark" ? "light" : "dark");
    },
  }));

  applyToRoot(env, store.getState().theme);
  store.subscribe((state, previous) => {
    if (state.theme !== previous.theme) applyToRoot(env, state.theme);
  });

  const onSchemeChange = (event: { matches: boolean }) => {
    const systemTheme: ThemeName = event.matches ? "dark" : "light";
    const { preference } = store.getState();
    store.setState({ systemTheme, theme: resolveTheme(preference, systemTheme) });
  };
  if (schemeQuery?.addEventListener) schemeQuery.addEventListener("change", onSchemeChange);
  else schemeQuery?.addListener?.(onSchemeChange);

  return store;
};

/**
 * The browser's storage, OS scheme and `<html>`. Embedded (the plugin build), the host owns the theme:
 * `<html>` is the host's (the theme goes on the app's root instead, plugin spec §4), and no OS-scheme
 * listener is added, since none could be taken off when the plugin unloads (F23).
 */
export const browserEnvironment = (embedded: boolean = __SEMANTRA_EMBEDDED__): ThemeEnvironment => {
  const hasWindow = typeof window !== "undefined";
  return {
    getStorage: () => (hasWindow ? savedState : null),
    matchMedia: !embedded && hasWindow && typeof window.matchMedia === "function" ? (query) => window.matchMedia(query) : null,
    root: !embedded && typeof document !== "undefined" ? document.documentElement : null,
  };
};

/** The app's one theme store. */
const environment = browserEnvironment();
export const useThemeStore = createThemeStore(environment);
onStorageMoved({
  read: () => {
    const preference = readStoredPreference(environment);
    useThemeStore.setState(({ systemTheme }) => ({ preference, theme: resolveTheme(preference, systemTheme) }));
  },
});
