import { absoluteAppUrl, ROUTES } from "@/shared/config/routes";

/**
 * Where a sign-in returns to (#218): the Scene the visitor had open, or the page that sent them.
 * The provider's round trip reloads the app, so the router state that said where they came from
 * is gone by the time they are back on `/login`: the path waits in this tab's session storage.
 */
export const SIGN_IN_RETURN_KEY = "semantra.signIn.returnTo";

const isLoginPathname = (pathname: string): boolean => pathname.replace(/\/+$/, "") === ROUTES.login;

/**
 * Is this browser path the sign-in page? `pathname` is the full path, the deploy's base path
 * (`BASE_URL`) included, as the address bar has it before the router runs.
 */
export const isSignInPagePath = (pathname: string, base: string = import.meta.env.BASE_URL): boolean => {
  const trimmedBase = base.replace(/\/+$/, "");
  const routerPath =
    trimmedBase && pathname.startsWith(trimmedBase) ? pathname.slice(trimmedBase.length) || "/" : pathname;
  return isLoginPathname(routerPath);
};

/** Tabs, newlines and other control characters, and whitespace: a browser skips some inside a URL. */
const CONTROL_OR_SPACE = /[\p{Cc}\s]/u;
/** Any origin will do: a path that stays on it is a path in this app. */
const HERE = "https://semantra.invalid";

/**
 * A router path a sign-in may return to: one in this app and not the sign-in page itself. A path
 * with a control character or whitespace in it, or one a browser would read as another site's
 * address (`//x`, `/\x`, `/<tab>/x`), returns to the Scene, and so does anything else.
 */
export const safeReturnPath = (path: string | null | undefined): string => {
  if (!path || !path.startsWith("/") || CONTROL_OR_SPACE.test(path)) return ROUTES.scene;
  let url: URL;
  try {
    url = new URL(path, HERE);
  } catch {
    return ROUTES.scene;
  }
  if (url.origin !== HERE || isLoginPathname(url.pathname)) return ROUTES.scene;
  return path;
};

/**
 * Where the visitor was, from the router state `RequireAuth` and the toolbar's Sign in link leave
 * on the way to `/login` (`{ from: location }`): its path, search and hash. Null without one.
 */
export const returnPathFromState = (state: unknown): string | null => {
  const from = (state as { from?: unknown } | null)?.from;
  if (!from || typeof from !== "object") return null;
  const { pathname, search, hash } = from as { pathname?: unknown; search?: unknown; hash?: unknown };
  if (typeof pathname !== "string") return null;
  return `${pathname}${typeof search === "string" ? search : ""}${typeof hash === "string" ? hash : ""}`;
};

/** Keeps the path for the provider's round trip. Storage that refuses only loses the way back. */
export const rememberReturnPath = (path: string): void => {
  try {
    sessionStorage.setItem(SIGN_IN_RETURN_KEY, path);
  } catch {
    // Private windows and full storage: the sign-in still works and lands on the Scene.
  }
};

/** The path kept for this sign-in, left in place: a second try after a failed return reuses it. */
export const peekReturnPath = (): string | null => {
  try {
    return sessionStorage.getItem(SIGN_IN_RETURN_KEY);
  } catch {
    return null;
  }
};

/** The path kept for this sign-in, once: it is forgotten as it is read. */
export const takeReturnPath = (): string | null => {
  try {
    const path = sessionStorage.getItem(SIGN_IN_RETURN_KEY);
    sessionStorage.removeItem(SIGN_IN_RETURN_KEY);
    return path;
  } catch {
    return null;
  }
};

/**
 * A sign-in in a tab of its own, for a page whose graph must stay open (Ask). The provider's round
 * trip drops the address, so the tab keeps in its session storage that it has nowhere to go back to.
 */
const OWN_TAB_KEY = "semantra.signIn.ownTab";
const OWN_TAB_PARAM = "tab";

export const signInTabUrl = (): string => `${absoluteAppUrl(ROUTES.login)}?${OWN_TAB_PARAM}=ask`;

/**
 * Is this tab one opened only to sign in? `fresh` on a visit that is no provider's return: it goes by
 * its own address, and a mark left by an abandoned attempt is dropped.
 */
export const isSignInTab = (search: string, fresh: boolean): boolean => {
  try {
    if (new URLSearchParams(search).has(OWN_TAB_PARAM)) sessionStorage.setItem(OWN_TAB_KEY, "1");
    else if (fresh) sessionStorage.removeItem(OWN_TAB_KEY);
    return sessionStorage.getItem(OWN_TAB_KEY) !== null;
  } catch {
    return false;
  }
};
