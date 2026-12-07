import type { Session } from "@supabase/supabase-js";

/**
 * The GitHub token a GitHub sign-in hands over (Supabase's `provider_token`), kept for the GitHub
 * connector. Supabase's GitHub provider is a classic OAuth App asking only for `user:email`, so the
 * token reads public repositories at GitHub's signed-in limit and writes nothing.
 *
 * Supabase passes it once, on the session right after the sign-in, and never stores or renews it,
 * so it is kept here (localStorage, the same exposure as the Supabase session), with the user it
 * belongs to. OAuth App tokens do not expire until revoked.
 */

export const GITHUB_SIGN_IN_TOKEN_KEY = "semantra.github.signInToken";

interface Kept {
  userId: string;
  token: string;
}

// GitHub writes its OAuth App access tokens `gho_…`: a Google sign-in's token is never kept.
const GITHUB_OAUTH_TOKEN = /^gho_[A-Za-z0-9_]+$/;

const read = (): Kept | null => {
  try {
    const raw = localStorage.getItem(GITHUB_SIGN_IN_TOKEN_KEY);
    if (!raw) return null;
    const kept = JSON.parse(raw) as Partial<Kept>;
    return typeof kept.userId === "string" && typeof kept.token === "string" ? { userId: kept.userId, token: kept.token } : null;
  } catch {
    return null;
  }
};

export const forgetGithubSignInToken = (): void => {
  try {
    localStorage.removeItem(GITHUB_SIGN_IN_TOKEN_KEY);
  } catch {
    // Storage is blocked: nothing was kept.
  }
};

/**
 * Follows Supabase's session: keeps a GitHub sign-in's token, forgets it on sign-out or when
 * another account signs in, and leaves it alone on a session without one (a reload, a renewal).
 */
export const followGithubSignInToken = (session: Session | null): void => {
  if (!session) {
    forgetGithubSignInToken();
    return;
  }
  const token = session.provider_token;
  if (typeof token === "string" && GITHUB_OAUTH_TOKEN.test(token)) {
    try {
      localStorage.setItem(GITHUB_SIGN_IN_TOKEN_KEY, JSON.stringify({ userId: session.user.id, token }));
    } catch {
      // Storage is blocked: the connector reads with the App or without a token.
    }
    return;
  }
  if (read()?.userId !== session.user.id) forgetGithubSignInToken();
};

/** The kept token, or null: not signed in with GitHub on this browser. */
export const githubSignInToken = (): string | null => read()?.token ?? null;
