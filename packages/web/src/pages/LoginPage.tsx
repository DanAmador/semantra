import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { LOGIN_COPY } from "./loginCopy";

import { Workbench } from "@/features/shell/workbench/Workbench";
import { useAuth, type SignInProblem, type SignInProvider } from "@/shared/auth/AuthProvider";
import { SIGN_IN_PROVIDERS } from "@/shared/auth/signInProviders";
import { isSignInTab, peekReturnPath, returnPathFromState, safeReturnPath, takeReturnPath } from "@/shared/auth/signInReturn";
import { ROUTES } from "@/shared/config/routes";
import { isEmbedded } from "@/shared/host/currentHost";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Button } from "@/shared/ui/primitives/button";
import { Card, CardContent } from "@/shared/ui/primitives/card";

/** Google's "G", in its own colours, as its sign-in guidelines ask. */
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" aria-hidden="true" className="h-5 w-5">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

/** GitHub's mark, in the text colour. */
const GitHubMark = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
    <path
      fill="currentColor"
      d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
    />
  </svg>
);

const MARKS: Record<SignInProvider, ReactNode> = { google: <GoogleMark />, github: <GitHubMark /> };

const PROVIDERS: readonly { id: SignInProvider; mark: ReactNode }[] = SIGN_IN_PROVIDERS.map((id) => ({ id, mark: MARKS[id] }));

/**
 * What the provider's return put in the address: Supabase sends a one-time `code` back to `/login`,
 * or an `error` (in the query, or after the hash) when the sign-in did not happen.
 */
const readProviderReturn = (search: string, hash: string) => {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const either = (key: string) => query.has(key) || fragment.has(key);
  return {
    error: either("error") || either("error_code") || either("error_description"),
    code: query.has("code"),
  };
};

/**
 * Sign in (#218; #169 ruling 2): Google and GitHub, through Supabase Auth, and nothing else. The
 * button leaves for the provider, which comes back here; this page then returns to where the
 * visitor was: the page that sent them (`RequireAuth` and the account slot pass `state.from`), or,
 * after the provider's round trip, the path kept for it in this tab. With nowhere to go back to, the
 * Scene. A sign-in that did not happen says so in fixed words, and the buttons are offered again.
 *
 * A Workbench page with nothing of the Scene in it. It sits outside `AppLayout` (`AppRouter`), so
 * the Scene is not kept alive behind it; the provider's round trip reloads the app anyway.
 */
export const LoginPage = () => {
  const { session, loading, mode, signInWithProvider, finishSignIn } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const fromState = returnPathFromState(location.state);
  const [providerReturn] = useState(() => readProviderReturn(location.search, location.hash));
  const [ownTab] = useState(() => isSignInTab(location.search, !providerReturn.error && !providerReturn.code));
  const [problem, setProblem] = useState<SignInProblem | null>(providerReturn.error ? "did-not-finish" : null);
  const [finishing, setFinishing] = useState(providerReturn.code && !providerReturn.error);
  const [opening, setOpening] = useState<SignInProvider | null>(null);
  const signedIn = session !== null;
  const leaving = useRef(false);

  // Signed in, now or already: back where the visitor was, once. A tab opened only for this has done its job.
  useEffect(() => {
    if (!signedIn || leaving.current) return;
    leaving.current = true;
    if (ownTab) {
      window.close();
      return;
    }
    const kept = takeReturnPath();
    navigate(safeReturnPath(fromState ?? kept), { replace: true });
  }, [signedIn, ownTab, fromState, navigate]);

  // The provider's return, read once: wait for the code to become a session, or say it did not.
  const returnRead = useRef(false);
  useEffect(() => {
    if (returnRead.current) return;
    returnRead.current = true;
    const cleanAddress = () => navigate({ pathname: ROUTES.login }, { replace: true, state: location.state as unknown });
    if (providerReturn.error) {
      cleanAddress();
      return;
    }
    if (!providerReturn.code) {
      // A visit that is no provider's return: a path an abandoned attempt left in this tab is stale,
      // so this visit goes by its own `state.from`, or to the Scene.
      takeReturnPath();
      return;
    }
    void finishSignIn().then((outcome) => {
      if (!outcome) return; // The session arrives through the provider and the page leaves.
      setFinishing(false);
      setProblem(outcome);
      cleanAddress();
    });
  }, [providerReturn, finishSignIn, navigate, location.state]);

  // Back from the provider's page with the browser's Back: the buttons work again.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setOpening(null);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const start = async (provider: SignInProvider) => {
    setProblem(null);
    setOpening(provider);
    const outcome = await signInWithProvider(provider, safeReturnPath(fromState ?? peekReturnPath()));
    if (outcome) {
      setProblem(outcome);
      setOpening(null);
    } else if (isEmbedded()) {
      // Inside another app the system browser has the sign-in and this window stays: no pageshow
      // ever comes back, so the buttons are offered again now (F5).
      setOpening(null);
    }
  };

  // Shown where the browser does not let a page close its own tab.
  if (ownTab && signedIn) {
    return (
      <Workbench title={LOGIN_COPY.ownTab.title} description={LOGIN_COPY.ownTab.done}>
        <Button asChild variant="outline" className="w-fit">
          <Link to={ROUTES.scene}>{LOGIN_COPY.ownTab.openHere}</Link>
        </Button>
      </Workbench>
    );
  }

  const busy = loading || finishing || signedIn;

  return (
    <Workbench title={LOGIN_COPY.title} description={LOGIN_COPY.description}>
      <Card>
        <CardContent className="flex flex-col gap-5 p-6">
          {problem && !busy ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/40 px-3 py-2.5 text-[13px] text-destructive"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {LOGIN_COPY.problems[problem]}
            </p>
          ) : null}
          {busy ? (
            <LoadingState message={finishing ? LOGIN_COPY.finishing : LOGIN_COPY.loading} className="justify-center py-8" />
          ) : (
            <div className="grid gap-2">
              {PROVIDERS.map(({ id, mark }) => (
                <Button
                  key={id}
                  variant="outline"
                  disabled={opening !== null}
                  onClick={() => void start(id)}
                  className="h-11 w-full justify-center gap-2.5 bg-card text-sm [&_svg]:size-5"
                >
                  {mark}
                  {opening === id ? LOGIN_COPY.providers[id].opening : LOGIN_COPY.providers[id].start}
                </Button>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-2 text-[13px] text-muted-foreground">
            <p>{ownTab ? LOGIN_COPY.ownTab.about : LOGIN_COPY.about}</p>
            {ownTab ? null : <p>{LOGIN_COPY.withoutOne}</p>}
            {mode === "stub" ? <p>{LOGIN_COPY.stubMode}</p> : null}
          </div>
          {/* Plain links: the legal pages are static files, not routes of this app. */}
          <nav aria-label="Legal" className="flex gap-3 text-[13px] text-muted-foreground">
            <a className="underline" href="/impressum">Impressum</a>
            <a className="underline" href="/privacy">Privacy</a>
          </nav>
        </CardContent>
      </Card>
    </Workbench>
  );
};
