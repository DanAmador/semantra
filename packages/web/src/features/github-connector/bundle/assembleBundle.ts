import type {
  GitHubBundle,
  GitHubBundleCommit,
  GitHubBundleIssue,
  GitHubBundleLabel,
  GitHubBundleMilestone,
  GitHubBundlePerson,
  GitHubBundlePull,
  GitHubBundleRelease,
  GitHubBundleRepository,
} from "@semantra/core";

import { assignPullToRelease, type ReleaseWindow } from "./assignReleases";
import {
  type FetchedIssue,
  type FetchedPull,
  issueId,
  issueRecordOf,
  labelRecord,
  type LabelRef,
  type MilestoneRow,
  type PersonRow,
  pullId,
  pullRecordOf,
  UNRELEASED_ID,
  unreleasedRecord,
  withFirstOrders,
} from "./flatten";

/**
 * The bundle from what was fetched, whichever API fetched it: each merged pull request placed in
 * the release that shipped it, each issue in the release it came with, their people, labels and
 * milestones collected, the links between them kept only where both ends are in the bundle, and
 * the commits of the bundle it replaces carried over. Pure: `fetchBundle.ts` (REST) and
 * `fetchBundleGraphql.ts` fetch, this assembles.
 */

export interface AssembleInput {
  repository: GitHubBundleRepository;
  /** The tagged releases read, oldest first (no Unreleased stand-in: added here when needed). */
  releases: GitHubBundleRelease[];
  /** Each release's window, oldest first. */
  windows: ReleaseWindow[];
  /**
   * When the release before the oldest read was published, if there is one: a pull request merged
   * by then shipped in it or earlier, so it is not in the bundle.
   */
  since?: string;
  pulls: FetchedPull[];
  issues: FetchedIssue[];
  /** The bundle this one replaces, whose loaded commits carry over. */
  carry?: GitHubBundle;
}

/** Commits fetched for pull requests before, kept by pull request id with the people they name. */
const carriedFrom = (bundle: GitHubBundle | undefined) => {
  const commits = new Map<string, GitHubBundleCommit[]>();
  if (bundle) {
    const loaded = new Set(bundle.pulls.filter((pull) => pull.commitsLoaded).map((pull) => pull.id));
    for (const commit of bundle.commits) {
      if (!loaded.has(commit.pull)) continue;
      commits.set(commit.pull, [...(commits.get(commit.pull) ?? []), commit]);
    }
    for (const id of loaded) if (!commits.has(id)) commits.set(id, []);
  }
  return {
    commits,
    people: new Map((bundle?.people ?? []).map((person) => [person.id, person])),
  };
};

export const assembleBundle = (input: AssembleInput): GitHubBundle => {
  const { repository, windows } = input;
  const releases = [...input.releases];
  const unreleasedOrder = releases.length + 1;
  const sinceTime = input.since ? Date.parse(input.since) : undefined;
  const byDate = windows.map((window) => ({ ...window, commitShas: null }));

  /**
   * Where a pull request goes, `undefined` when it shipped before the fetched releases. Found by
   * its merge commit, it stays there. Otherwise one merged before the release that bounds the
   * window shipped in that release or earlier; any other is placed by date (merged into another
   * branch, or a window GitHub could not answer), else it is Unreleased.
   */
  const placeOf = (pull: { mergeCommit: string; mergedAt: string }) => {
    const placed = assignPullToRelease(pull, windows);
    const window = placed && windows.find((candidate) => candidate.releaseId === placed.releaseId);
    if (window && pull.mergeCommit !== "" && window.commitShas?.has(pull.mergeCommit)) return placed;
    if (sinceTime !== undefined && Date.parse(pull.mergedAt) <= sinceTime) return undefined;
    return placed ?? assignPullToRelease(pull, byDate) ?? { releaseId: UNRELEASED_ID, releaseOrder: unreleasedOrder };
  };

  // Their orders are set by `withFirstOrders` below.
  const people = new Map<string, GitHubBundlePerson>();
  const addPeople = (...rows: (PersonRow | undefined)[]) => {
    for (const row of rows) if (row && !people.has(row.id)) people.set(row.id, { ...row, releaseOrder: 0 });
  };
  const labels = new Map<string, GitHubBundleLabel>();
  const addLabels = (refs: readonly LabelRef[]) => {
    for (const ref of refs) {
      const named = typeof ref === "string" ? { name: ref } : ref;
      if (!named.name) continue;
      const record = labelRecord({ ...named, name: named.name }, repository.url);
      // A label GitHub sent with its colour once keeps it.
      const known = labels.get(record.id);
      if (!known || (known.color === "" && record.color !== "")) labels.set(record.id, { ...record, releaseOrder: 0 });
    }
  };
  const milestones = new Map<string, GitHubBundleMilestone>();
  const addMilestone = (row: MilestoneRow | undefined) => {
    if (row && !milestones.has(row.id)) milestones.set(row.id, { ...row, releaseOrder: 0 });
  };

  const carried = carriedFrom(input.carry);
  const pulls: GitHubBundlePull[] = [];
  const commits: GitHubBundleCommit[] = [];
  for (const fetched of input.pulls) {
    const release = placeOf(fetched);
    if (!release) continue;
    const pull = pullRecordOf(fetched, release.releaseId, release.releaseOrder);
    addPeople(fetched.author, ...fetched.assignees, ...fetched.commenters);
    addLabels(fetched.labels);
    addMilestone(fetched.milestone);
    const kept = carried.commits.get(pull.id);
    if (kept) {
      pull.commitsLoaded = true;
      for (const commit of kept) {
        commits.push({ ...commit, releaseOrder: pull.releaseOrder });
        addPeople(commit.author ? carried.people.get(commit.author) : undefined);
      }
    }
    pulls.push(pull);
  }

  // What closes an issue, from both sides: the pull request's own record (or its keywords) and
  // the issue's record of the pull requests that close it.
  const pullsById = new Map(pulls.map((pull) => [pull.id, pull]));
  for (const fetched of input.issues) {
    for (const number of fetched.closedBy) {
      const pull = pullsById.get(pullId(number));
      const id = issueId(fetched.number);
      if (pull && !(pull.closes ?? []).includes(id)) pull.closes = [...(pull.closes ?? []), id];
    }
  }

  // An issue closed by a fetched pull request came with that pull request's release, the earliest
  // when several close it; any other with the first release published after it was opened.
  const closer = new Map<string, GitHubBundlePull>();
  for (const pull of pulls) {
    for (const id of pull.closes ?? []) {
      const known = closer.get(id);
      if (!known || pull.releaseOrder < known.releaseOrder) closer.set(id, pull);
    }
  }
  const issues: GitHubBundleIssue[] = input.issues.map((fetched) => {
    const closing = closer.get(issueId(fetched.number));
    const release = closing
      ? { releaseId: closing.release, releaseOrder: closing.releaseOrder }
      : (assignPullToRelease({ mergeCommit: "", mergedAt: fetched.createdAt }, byDate) ?? {
          releaseId: UNRELEASED_ID,
          releaseOrder: unreleasedOrder,
        });
    addPeople(fetched.author, ...fetched.assignees, ...fetched.commenters);
    addLabels(fetched.labels);
    addMilestone(fetched.milestone);
    return issueRecordOf(fetched, release.releaseId, release.releaseOrder);
  });

  // Links only where both ends are in the bundle.
  const fetchedIssues = new Set(issues.map((issue) => issue.id));
  const linkedPulls = pulls.map((pull) => ({ ...pull, closes: (pull.closes ?? []).filter((id) => fetchedIssues.has(id)) }));
  const linkedIssues = issues.map((issue) =>
    issue.mentionedInIssues || issue.mentionedInPulls
      ? {
          ...issue,
          mentionedInIssues: (issue.mentionedInIssues ?? []).filter((id) => fetchedIssues.has(id)),
          mentionedInPulls: (issue.mentionedInPulls ?? []).filter((id) => pullsById.has(id)),
        }
      : issue,
  );

  if ([...pulls, ...issues].some((record) => record.release === UNRELEASED_ID)) {
    releases.push(unreleasedRecord(repository.id, releases.at(-1)?.id, unreleasedOrder, repository.url));
  }

  return withFirstOrders({
    repository: [repository],
    releases,
    pulls: linkedPulls,
    people: [...people.values()],
    commits,
    issues: linkedIssues,
    labels: [...labels.values()],
    milestones: [...milestones.values()],
  });
};
