/**
 * Places a merged pull request in the release that shipped it. Each release's window is the set of
 * commits GitHub's compare reports between it and the release before; the oldest fetched release
 * (or any whose compare failed) has none, so it falls back to dates.
 */

/**
 * How far before the release that bounds the window pull requests (and issues) are still read: one
 * merged before that release was published but after its tag was cut ships in the next, and the
 * window finds it there, as long as it was read.
 */
export const PULL_SLACK_MS = 30 * 24 * 60 * 60 * 1000;

export interface ReleaseWindow {
  releaseId: string;
  releaseOrder: number;
  /** The commits new in this release; `null` when compare is unavailable, so dates decide. */
  commitShas: ReadonlySet<string> | null;
  publishedAt?: string;
}

/**
 * The first window, oldest first, whose commits hold the pull request's merge commit, or, for a
 * window without commits, that was published at or after the merge. A pull request without a merge
 * commit (`""`, when the API stops sending it) can't be found by sha, so every window places it by
 * date. `null` when no window takes it: it merged after the newest release, so it belongs to
 * Unreleased.
 */
export const assignPullToRelease = (
  pull: { mergeCommit: string; mergedAt: string },
  windowsOldestFirst: ReleaseWindow[],
): { releaseId: string; releaseOrder: number } | null => {
  const mergedAt = Date.parse(pull.mergedAt);
  const byDate = pull.mergeCommit === "";
  const window = windowsOldestFirst.find((candidate) =>
    candidate.commitShas && !byDate
      ? candidate.commitShas.has(pull.mergeCommit)
      : candidate.publishedAt !== undefined && mergedAt <= Date.parse(candidate.publishedAt),
  );
  return window ? { releaseId: window.releaseId, releaseOrder: window.releaseOrder } : null;
};
