import { toast } from "sonner";

import { GithubAuthError, GithubNotFoundError, GithubRateLimitError } from "./api/githubFetch";
import { disconnectGithub } from "./auth/githubAuth";
import { GITHUB_COPY } from "./githubCopy";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";

/** The hour and minute GitHub accepts requests again, in the reader's own clock. */
const resetTime = (resetAt: number): string =>
  new Date(resetAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * What a failed GitHub fetch says, in words: the wait GitHub asks for, a connection it stopped
 * accepting, a repository that is private or not there, else that the repository could not be
 * fetched (with the error's own words as the detail). A connection GitHub refused is forgotten
 * here, so the pane offers to connect again.
 */
export const githubProblem = (error: unknown, repo: string): { message: string; detail?: string } => {
  if (error instanceof GithubRateLimitError) {
    const words = error.anonymous ? GITHUB_COPY.rateLimitedAnonymous : GITHUB_COPY.rateLimited;
    return { message: fillMessage(words, { time: resetTime(error.resetAt) }) };
  }
  if (error instanceof GithubAuthError) {
    disconnectGithub();
    return { message: GITHUB_COPY.authLost };
  }
  // Asked with a token and without (`withGithubAccess`), GitHub still found nothing.
  if (error instanceof GithubNotFoundError) return { message: fillMessage(GITHUB_COPY.notFound, { repo }) };
  const detail = error instanceof Error && error.message ? error.message : undefined;
  return { message: fillMessage(GITHUB_COPY.failed, { repo }), ...(detail ? { detail } : {}) };
};

/** {@link githubProblem} as an error toast. */
export const toastGithubProblem = (error: unknown, repo: string): void => {
  const { message, detail } = githubProblem(error, repo);
  toast.error(message, detail ? { description: detail } : undefined);
};
