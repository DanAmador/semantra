
import { createGithubClient } from "./api/githubClient";
import { GithubAuthError, GithubForbiddenError, GithubNotFoundError } from "./api/githubFetch";
import { getAccessToken } from "./auth/githubAuth";

import { forgetGithubSignInToken, githubSignInToken } from "@/shared/auth/githubSignInToken";

type Gh = ReturnType<typeof createGithubClient>;

let gh: Gh | null = null;
let signInGh: Gh | null = null;
let anonymousGh: Gh | null = null;

/**
 * The one GitHub client of this tab, made on first use: every request the pane and the node
 * actions send waits in its one queue and reads its one ETag cache (`githubFetch.ts`), with the
 * token this browser keeps (`getAccessToken`, renewed when it is about to run out).
 */
export const githubClient = (): Gh => (gh ??= createGithubClient({ getToken: getAccessToken }));

/**
 * The client that sends the token a GitHub sign-in handed over (`githubSignInToken`): every public
 * repository at the signed-in limit, wherever the App is installed or not.
 */
export const githubSignInClient = (): Gh => (signInGh ??= createGithubClient({ getToken: async () => githubSignInToken() }));

/** The client that sends no token: public repositories only, 60 requests an hour per address. */
export const githubAnonymousClient = (): Gh => (anonymousGh ??= createGithubClient({ getToken: async () => null }));

/**
 * How a fetch reached GitHub: with a token over GraphQL, exact (`FetchBundleOptions.graphql`), at
 * GitHub's higher limit; with none over REST, by merge date (`FetchBundleOptions.exact`).
 */
export interface GithubAccess {
  gh: Gh;
  exact: boolean;
  /** A token went with it, so GraphQL is open to it (GitHub has no GraphQL without one). */
  graphql: boolean;
  /** No token went with it: what a person reads about the limit and the placement says so. */
  anonymous: boolean;
}

const refused = (error: unknown): boolean => error instanceof GithubNotFoundError || error instanceof GithubForbiddenError;

/**
 * Run a fetch with the best access this browser has, in turn: the GitHub sign-in's token (public
 * repositories anywhere), the App's token (private ones where it is installed), then none. A 404
 * or 403 moves on to the next, since each token reaches repositories the others do not; a sign-in
 * token GitHub no longer accepts (401, revoked) is forgotten and moved past too. Anything else (a
 * rate limit, a refused connection) is thrown.
 */
export const withGithubAccess = async <T>(run: (access: GithubAccess) => Promise<T>): Promise<T> => {
  if (githubSignInToken() !== null) {
    try {
      return await run({ gh: githubSignInClient(), exact: true, graphql: true, anonymous: false });
    } catch (error) {
      if (error instanceof GithubAuthError) forgetGithubSignInToken();
      else if (!refused(error)) throw error;
    }
  }
  const anonymous = (): Promise<T> => run({ gh: githubAnonymousClient(), exact: false, graphql: false, anonymous: true });
  if ((await getAccessToken()) === null) return anonymous();
  try {
    return await run({ gh: githubClient(), exact: true, graphql: true, anonymous: false });
  } catch (error) {
    if (refused(error)) return anonymous();
    throw error;
  }
};
