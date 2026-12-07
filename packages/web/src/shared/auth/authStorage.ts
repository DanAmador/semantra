/**
 * Where this browser keeps an Account's session: Supabase's auth client writes it under this key
 * (#218). Read here, with nothing of supabase-js, so the app knows at once whether there is a
 * session to keep, and loads the client only then.
 */
export const SUPABASE_AUTH_STORAGE_KEY = "semantra.auth";

/** Does this browser keep an Account's session? Storage that refuses reads as no. */
export const hasStoredAccountSession = (): boolean => {
  try {
    return localStorage.getItem(SUPABASE_AUTH_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
};

/**
 * Did this browser start a sign-in that has not come back yet? Supabase keeps the PKCE verifier
 * (under the session's key plus `-code-verifier`) from the button press until the code is traded.
 * Only then is there a provider's return for `/login` to read.
 */
export const hasPendingSignIn = (): boolean => readPendingVerifier() !== null;

/** Where Supabase keeps the PKCE verifier of a sign-in under way. */
const VERIFIER_KEY = `${SUPABASE_AUTH_STORAGE_KEY}-code-verifier`;

/** The PKCE verifier of the sign-in under way, as stored; null with none, or storage that refuses. */
export const readPendingVerifier = (): string | null => {
  try {
    return localStorage.getItem(VERIFIER_KEY);
  } catch {
    return null;
  }
};

/**
 * Puts a verifier back. supabase-js forgets it on any answer to a trade, refused ones included, so a
 * stray or stale code coming back first would otherwise cancel the sign-in still under way.
 */
export const restorePendingVerifier = (verifier: string): void => {
  try {
    localStorage.setItem(VERIFIER_KEY, verifier);
  } catch {
    // Storage refused: the person starts the sign-in again.
  }
};

/**
 * Drops the stored session by hand, for a Sign out that Supabase could not take (offline, or the
 * client's code did not load). Other tabs hear it through the storage event.
 */
export const forgetStoredAccountSession = (): void => {
  try {
    localStorage.removeItem(SUPABASE_AUTH_STORAGE_KEY);
  } catch {
    // Storage refused: the session is gone from this page at least.
  }
};

const signedInHereListeners = new Set<() => void>();

/**
 * A sign-in that finished in this page without a reload: the Obsidian plugin's, whose code comes
 * back through the host and is traded here (plugin spec R24). The browser's own sign-in reloads
 * the app, and another tab's is heard through the storage event; this is the one left. Returns the
 * unsubscribe.
 */
export const onSignedInHere = (listener: () => void): (() => void) => {
  signedInHereListeners.add(listener);
  return () => {
    signedInHereListeners.delete(listener);
  };
};

/** Says a session was just stored in this page, so the app's Account follows it. */
export const announceSignedInHere = (): void => {
  for (const listener of [...signedInHereListeners]) listener();
};
