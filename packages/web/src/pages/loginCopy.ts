import type { SignInProblem, SignInProvider } from "@/shared/auth/AuthProvider";

/** The sign-in page's words (#218). No em dashes. */
export const LOGIN_COPY = {
  title: "Sign in",
  description: "With your Google or GitHub account. There is no password to make.",
  providers: {
    google: { name: "Google", start: "Continue with Google", opening: "Opening Google…" },
    github: { name: "GitHub", start: "Continue with GitHub", opening: "Opening GitHub…" },
  } satisfies Record<SignInProvider, { name: string; start: string; opening: string }>,
  /** In a tab Ask opened for it, with the graph left in the other one. */
  ownTab: {
    about: "Signed in, you can ask questions in plain words, free every month. Your graph is still open in the other tab.",
    title: "You are signed in",
    done: "You can close this tab. Your graph and your question are in the other one.",
    openHere: "Open Semantra here",
  },
  /** What signing in gives you. */
  about: "Signing in lets you save, share and ask questions for free every month.",
  withoutOne: "Without an account, your work stays in this browser, as it does now.",
  /** Development only: `VITE_AUTH_MODE=stub`. */
  stubMode: "Stub mode: either button signs you in as the local stub user.",
  loading: "Loading…",
  finishing: "Signing you in…",
  /** Fixed words: what a provider puts in the address is never shown. */
  problems: {
    "not-set-up": "Sign in is not set up in this build yet. Your work stays in this browser.",
    "did-not-start": "Sign in could not start. Check your connection and try again.",
    "did-not-finish": "Sign in did not finish, so you are not signed in. Try again.",
  } satisfies Record<SignInProblem, string>,
} as const;
