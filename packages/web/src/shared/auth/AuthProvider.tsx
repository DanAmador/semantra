import { useLocalStorage } from "@uidotdev/usehooks";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { setAccessTokenProvider, setAuthHeaderProvider } from "@/shared/api/apiClient";
import { toAuthSession } from "@/shared/auth/accountSession";
import { getAuthHeaders } from "@/shared/auth/authHeaders";
import {
  forgetStoredAccountSession,
  hasPendingSignIn,
  hasStoredAccountSession,
  onSignedInHere,
  SUPABASE_AUTH_STORAGE_KEY,
} from "@/shared/auth/authStorage";
import { followGithubSignInToken, forgetGithubSignInToken } from "@/shared/auth/githubSignInToken";
import { signInThroughHost } from "@/shared/auth/hostSignIn";
import { loadSupabaseAuth } from "@/shared/auth/loadSupabaseAuth";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { isSignInPagePath, rememberReturnPath } from "@/shared/auth/signInReturn";
import {
  createStubSession,
  normalizeStoredStubSession,
  STUB_SESSION_KEY,
  type StubSessionDefaults,
} from "@/shared/auth/stubSession";
import { absoluteAppUrl, ROUTES } from "@/shared/config/routes";
import { isStaticMode } from "@/shared/config/staticMode";
import { supabaseProject } from "@/shared/config/supabaseProject";
import { isEmbedded } from "@/shared/host/currentHost";

export type AuthMode = "stub" | "supabase";

/** The two ways to sign in (#160 ruling 3, #218). There is no password. */
export type SignInProvider = "google" | "github";

/**
 * Why a sign-in did not happen: the build names no Supabase project (`not-set-up`), the provider's
 * page could not be opened (`did-not-start`), or the provider sent the browser back without one
 * (`did-not-finish`). The sign-in page words each one.
 */
export type SignInProblem = "not-set-up" | "did-not-start" | "did-not-finish";

export interface AuthSession {
  user: {
    id: string;
    email: string | null;
    /** The name the provider gave, when it gave one (#218). Stub sessions have none. */
    name?: string | null;
  };
  /** Supabase's access token. Nothing sends it yet: `getAuthHeaders` sends stub ids only. */
  accessToken?: string | null;
  isStub?: boolean;
}

interface AuthContextValue {
  session: AuthSession | null;
  /**
   * Who is signed in is not known yet. Only what shows or needs the Account waits on it: the
   * account slot, `/login` and `RequireAuth`. In supabase mode it lasts while a stored session waits
   * for Supabase (a refresh may take a round trip, or longer offline); a visitor with none is known
   * signed out at once.
   */
  loading: boolean;
  /**
   * The app's request headers are not set yet, so nothing may ask the server (#218 review). The
   * layout waits on this alone: stub mode's first render, while the static demo's guest session is
   * made. Never in supabase mode, where an Account's session adds nothing to the app's requests.
   */
  headersPending: boolean;
  mode: AuthMode;
  /**
   * Starts a sign-in with Google or GitHub. In supabase mode the page then leaves for the provider
   * and comes back to `/login`, which returns to `returnTo` (a router path). Resolves with what went
   * wrong, or null.
   */
  signInWithProvider: (provider: SignInProvider, returnTo: string) => Promise<SignInProblem | null>;
  /** On the provider's return: resolves once the session is in, null, or with what went wrong. */
  finishSignIn: () => Promise<SignInProblem | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEFAULT_STUB_USER_ID = import.meta.env.VITE_STUB_USER_ID?.trim() || "dev";
const DEFAULT_STUB_EMAIL = import.meta.env.VITE_STUB_USER_EMAIL?.trim() || "dev@local.semantra";
// Auto-provisioned identity for the public static demo, so it reads as a guest session
// rather than a leaked dev email.
const DEMO_STUB_EMAIL = "demo@semantra.app";

/**
 * The static demo always runs as its guest stub: it has no accounts (AGENTS.md, Demo vs
 * production). Otherwise `VITE_AUTH_MODE` says, and left unset (or misspelt) a production build
 * signs in for real, never as the shared stub user, while development keeps the stub (#218 review).
 */
const resolveAuthMode = (): AuthMode => {
  if (isStaticMode) return "stub";
  const configured: string | undefined = import.meta.env.VITE_AUTH_MODE;
  if (configured === "supabase" || configured === "stub") return configured;
  return import.meta.env.PROD ? "supabase" : "stub";
};

const stubSessionDefaults: StubSessionDefaults = {
  userId: DEFAULT_STUB_USER_ID,
  email: DEFAULT_STUB_EMAIL,
};

const sameIdentity = (a: AuthSession | null, b: AuthSession | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.user.id === b.user.id &&
    a.user.email === b.user.email &&
    a.user.name === b.user.name &&
    a.accessToken === b.accessToken);

/**
 * The public plugin's guest is made anew at each start, so nothing is kept: in Obsidian this storage
 * is shared by every vault and plugin. A constant choice of hook, as `useAccountAuth` below.
 */
const useStubSession = isLocalOnly
  ? () => useState<AuthSession | null>(null)
  : () => useLocalStorage<AuthSession | null>(STUB_SESSION_KEY, null);

/** Stub mode: a session kept in local storage, made by either sign-in button. */
const useStubAuth = (enabled: boolean) => {
  const [session, setSession] = useStubSession();
  // Known after the mount below: the static demo's guest session is made there, and nothing may ask
  // the server before its request header is set.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    setSession((prev) => {
      if (prev) return normalizeStoredStubSession(prev, stubSessionDefaults);
      // The static demo has no real accounts, so auto-provision a guest stub session on first load.
      if (isStaticMode) return createStubSession(stubSessionDefaults, DEMO_STUB_EMAIL);
      return null;
    });
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the app opens: brings a kept session to today's shape
  }, [enabled]);

  const signIn = useCallback(async (): Promise<SignInProblem | null> => {
    setSession(createStubSession(stubSessionDefaults));
    return null;
  }, [setSession]);

  const signOut = useCallback(async () => {
    setSession(null);
  }, [setSession]);

  return { session, loading: !ready, signIn, signOut };
};

/**
 * Is there anything for the auth client to do as the app starts: a stored session to keep, or the
 * provider's return to read on `/login` after a sign-in this browser started? A visitor with
 * neither is signed out, and loads no Supabase code at all until they press a sign-in button.
 */
const clientNeededAtStart = (): boolean =>
  hasStoredAccountSession() || (isSignInPagePath(window.location.pathname) && hasPendingSignIn());

/** Supabase mode: Supabase Auth's session, through the one client that signs in. */
const useSupabaseAuth = (enabled: boolean) => {
  const configured = enabled && supabaseProject !== null;
  const [running, setRunning] = useState(() => configured && clientNeededAtStart());
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(running);

  useEffect(() => {
    if (!running) return;
    let live = true;
    let unsubscribe: (() => void) | undefined;
    loadSupabaseAuth()
      .then(({ getSupabaseAuth }) => {
        if (!live) return;
        const client = getSupabaseAuth();
        if (!client) {
          setLoading(false);
          return;
        }
        const { data } = client.auth.onAuthStateChange((_event, next) => {
          followGithubSignInToken(next);
          const nextSession = toAuthSession(next);
          setSession((prev) => (sameIdentity(prev, nextSession) ? prev : nextSession));
          setLoading(false);
        });
        // Asked of the client each time, which renews a token that has run out.
        setAccessTokenProvider(async () => (await client.auth.getSession()).data.session?.access_token ?? null);
        unsubscribe = () => {
          data.subscription.unsubscribe();
          setAccessTokenProvider(null);
        };
      })
      .catch(() => {
        // The client's code did not load (offline, a stale deploy): nobody can be shown signed in.
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [running]);

  // Another tab signed in or out. Supabase tells its own clients, but this tab may have none yet,
  // and a Sign out that Supabase could not take is only the stored session going.
  useEffect(() => {
    if (!configured) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SUPABASE_AUTH_STORAGE_KEY) return;
      if (event.key === null || event.newValue === null) setSession(null);
      else setRunning(true);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [configured]);

  // Signed in by this page without a reload (the Obsidian plugin's return, plugin spec R24): the
  // client starts if it had not, and its first event brings the new session.
  useEffect(() => (configured ? onSignedInHere(() => setRunning(true)) : undefined), [configured]);

  const signIn = useCallback(
    async (provider: SignInProvider, returnTo: string): Promise<SignInProblem | null> => {
      if (!configured) return "not-set-up";
      // Inside a host (Obsidian) this window can never leave for the provider: the system browser
      // signs in and the host brings the code back (plugin spec R24).
      if (isEmbedded()) return signInThroughHost(provider);
      rememberReturnPath(returnTo);
      try {
        const { getSupabaseAuth } = await loadSupabaseAuth();
        const client = getSupabaseAuth();
        if (!client) return "not-set-up";
        // Back to /login, one address to allow in Supabase per site; it returns to `returnTo` from there.
        const { error } = await client.auth.signInWithOAuth({
          provider,
          options: { redirectTo: absoluteAppUrl(ROUTES.login) },
        });
        return error ? "did-not-start" : null;
      } catch {
        return "did-not-start";
      }
    },
    [configured],
  );

  const finishSignIn = useCallback(async (): Promise<SignInProblem | null> => {
    if (!configured) return "not-set-up";
    try {
      const { getSupabaseAuth } = await loadSupabaseAuth();
      const client = getSupabaseAuth();
      if (!client) return "not-set-up";
      // The client trades the provider's code for a session as it starts; this waits for that.
      const { error } = await client.auth.initialize();
      if (error) return "did-not-finish";
      const { data } = await client.auth.getSession();
      return data.session ? null : "did-not-finish";
    } catch {
      return "did-not-finish";
    }
  }, [configured]);

  const signOut = useCallback(async () => {
    if (!configured) {
      setSession(null);
      return;
    }
    try {
      const { getSupabaseAuth } = await loadSupabaseAuth();
      // This browser only: other devices stay signed in.
      const result = await getSupabaseAuth()?.auth.signOut({ scope: "local" });
      // Supabase could not be reached, so its client kept the session. Sign out here all the same.
      if (result?.error) forgetStoredAccountSession();
    } catch {
      forgetStoredAccountSession();
    }
    forgetGithubSignInToken();
    setSession(null);
  }, [configured]);

  return { session, loading, signIn, finishSignIn, signOut };
};

const settled = async (): Promise<SignInProblem | null> => null;

/** No Account here: nobody is signed in, and a sign-in is not set up. */
const NO_ACCOUNT_AUTH: ReturnType<typeof useSupabaseAuth> = {
  session: null,
  loading: false,
  signIn: async () => "not-set-up",
  finishSignIn: async () => "not-set-up",
  signOut: async () => undefined,
};

/**
 * The local-only public Obsidian plugin (ticket 292) runs as the static guest and has no Supabase
 * mode. A constant choice of hook, so its file carries none of the sign-in code.
 */
const useAccountAuth = isLocalOnly ? () => NO_ACCOUNT_AUTH : useSupabaseAuth;

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const mode = resolveAuthMode();
  const stub = useStubAuth(mode === "stub");
  const supabase = useAccountAuth(mode === "supabase");
  const session = mode === "supabase" ? supabase.session : stub.session;
  const loading = mode === "supabase" ? supabase.loading : stub.loading;
  // Stub sessions set the request header; an Account's adds none, so supabase mode never holds the app.
  const headersPending = mode === "stub" ? stub.loading : false;

  useEffect(() => {
    setAuthHeaderProvider(session ? () => getAuthHeaders(session) : null);
    return () => {
      setAuthHeaderProvider(null);
    };
  }, [session]);

  const signInWithProvider = mode === "supabase" ? supabase.signIn : stub.signIn;
  const finishSignIn = mode === "supabase" ? supabase.finishSignIn : settled;
  const signOut = mode === "supabase" ? supabase.signOut : stub.signOut;

  const value = useMemo(
    () => ({ session, loading, headersPending, mode, signInWithProvider, finishSignIn, signOut }),
    [session, loading, headersPending, mode, signInWithProvider, finishSignIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider.");
  }
  return ctx;
};
