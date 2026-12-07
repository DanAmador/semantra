import type { SignInProblem, SignInProvider } from "@/shared/auth/AuthProvider";
import {
  announceSignedInHere,
  hasPendingSignIn,
  readPendingVerifier,
  restorePendingVerifier,
} from "@/shared/auth/authStorage";
import { loadSupabaseAuth } from "@/shared/auth/loadSupabaseAuth";
import { hostedAppUrl } from "@/shared/config/routes";
import { getHost } from "@/shared/host/currentHost";
import { isAuthReturnCode, isHttpsAddress } from "@/shared/host/hostPort";

/**
 * Every sign-in made inside a host (ticket 012; Obsidian plugin spec §13, R24). The app runs in
 * Obsidian's own window (`app://obsidian.md`), which cannot be sent to a provider and back, so the
 * sign-in goes through the system browser:
 *
 * 1. `signInThroughHost` starts Supabase's OAuth with PKCE (the one auth client, `flowType: "pkce"`),
 *    which keeps the verifier in this window's storage, with `skipBrowserRedirect` so this window
 *    never leaves, and asks the host to open the provider's address in the system browser.
 * 2. The provider sends the browser to the hosted `obsidian-return.html`, which hands the one-time
 *    code to `obsidian://semantra?do=auth&code=`; the plugin passes it to the app (`onAuthReturn`).
 * 3. `finishSignInThroughHost` trades it for a session with the kept verifier. Without that verifier
 *    the code is useless, so a code from anywhere else signs nobody in.
 *
 * The Account slot, the Save dialog and `AuthProvider`'s own sign-in all come here when embedded.
 */

/** The hosted page a browser sign-in returns to (`packages/web/public/obsidian-return.html`). */
export const OBSIDIAN_RETURN_PATH = "obsidian-return.html";
/** Never this page's own origin, which inside Obsidian is `app://obsidian.md`. */
export const OBSIDIAN_RETURN_URL = hostedAppUrl(OBSIDIAN_RETURN_PATH);

/** A sign-in started here whose session has not come back: only then is a code traded. */
let awaitingReturn = false;
/** Codes already tried for the sign-in under way: each is traded once. */
const tried = new Set<string>();
/**
 * Starts and returns run one after another, so a stray return in flight never drops the real one,
 * and never puts its verifier back over the one a sign-in started meanwhile wrote (F5).
 */
let queue: Promise<unknown> = Promise.resolve();

const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const run = queue.then(work);
  queue = run.catch(() => undefined);
  return run;
};

/** The one auth client, or null: a build with no Supabase project (the local edition) has none. */
const authClient = async () => {
  try {
    return (await loadSupabaseAuth()).getSupabaseAuth();
  } catch {
    return null;
  }
};

/** Why a step failed, in words that carry no code, token or address. */
const reason = (err: unknown): string => (err instanceof Error ? err.message : "unknown");

const startSignIn = async (provider: SignInProvider): Promise<SignInProblem | null> => {
  const host = getHost();
  const client = await authClient();
  if (!client) return "not-set-up";
  try {
    if (!host.openExternal) throw new Error("The host opens no addresses outside the app.");
    const { data, error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: OBSIDIAN_RETURN_URL, skipBrowserRedirect: true },
    });
    if (error) throw error;
    if (!data.url || !isHttpsAddress(data.url)) throw new Error("The provider's address is not https.");
    awaitingReturn = true;
    tried.clear();
    host.openExternal(data.url);
    return null;
  } catch (err) {
    // The reason only, never the address (it carries the PKCE challenge).
    console.debug("[host-sign-in] could not start:", reason(err));
    return "did-not-start";
  }
};

/**
 * Starts a sign-in with `provider` in the system browser. Resolves with what went wrong, or null
 * once the browser is on its way; the session arrives later, through `finishSignInThroughHost`.
 */
export const signInThroughHost = (provider: SignInProvider): Promise<SignInProblem | null> =>
  inTurn(() => startSignIn(provider));

/** What became of a code: a session, a trade Supabase refused, or a code not traded at all. */
export type HostSignInOutcome = "signed-in" | "refused" | "ignored";

const trade = async (code: string): Promise<HostSignInOutcome> => {
  if (!isAuthReturnCode(code)) {
    console.warn("Semantra: a sign-in return was ignored. Its code is not well formed.");
    return "ignored";
  }
  if (!awaitingReturn) {
    console.warn("Semantra: a sign-in return was ignored. No sign-in here is waiting for one.");
    return "ignored";
  }
  if (tried.has(code)) {
    console.warn("Semantra: a sign-in return was ignored. Its code was already tried.");
    return "ignored";
  }
  tried.add(code);
  const verifier = readPendingVerifier();
  try {
    const client = await authClient();
    if (!client) return "refused";
    const { data, error } = await client.auth.exchangeCodeForSession(code);
    if (!error && data.session) {
      awaitingReturn = false;
      tried.clear();
      announceSignedInHere();
      return "signed-in";
    }
    console.debug("[host-sign-in] the code was refused:", error ? reason(error) : "no session");
  } catch (err) {
    console.debug("[host-sign-in] the code could not be traded:", reason(err));
  }
  // A stray or stale code (another sign-in's, or one already used): the sign-in under way keeps
  // waiting for its own, with its verifier.
  if (verifier !== null && !hasPendingSignIn()) restorePendingVerifier(verifier);
  return "refused";
};

/** A code the host brought back: checked, then traded once, after any trade still in flight. */
export const finishSignInThroughHost = (code: string): Promise<HostSignInOutcome> => inTurn(() => trade(code));

/**
 * Forget a sign-in under way. The pane closing no longer does (F6: the host keeps a code that comes
 * back meanwhile), so this is the reset between tests.
 */
export const forgetSignInThroughHost = (): void => {
  awaitingReturn = false;
  tried.clear();
};
