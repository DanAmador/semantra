import type {
  GitHubBundle,
  GitHubBundleIssue,
  GitHubBundleLabel,
  GitHubBundleMilestone,
  GitHubBundlePerson,
  GitHubBundlePull,
  GitHubBundleRelease,
} from "@semantra/core";

import type { components } from "../api/githubRest.types";

/**
 * Pure flattening of GitHub records into the `GitHubBundle` the core `GITHUB_READY_MAPPING` reads.
 * Ids are prefixed by kind (`repo:`, `release:`, `pull:`, `issue:`, `person:`, `label:`,
 * `milestone:`, `commit:`) so they never collide, and every record but the repository carries
 * `releaseOrder`, the 1-based position of the release it first appears in (1 = oldest fetched
 * release).
 *
 * Pull requests and issues come from REST or GraphQL; each API's answer is first read into a
 * {@link FetchedPull} or {@link FetchedIssue} (REST's here, GraphQL's in `flattenGraphql.ts`), and
 * the records are made from those, so both paths give the same bundle.
 */

type Schemas = components["schemas"];

/** The stand-in release for pull requests merged after the newest fetched tag. */
export const UNRELEASED_ID = "release:unreleased";

const personId = (login: string) => `person:${login}`;
const labelId = (name: string) => `label:${name}`;
export const issueId = (number: number) => `issue:${number}`;
export const pullId = (number: number) => `pull:${number}`;
const milestoneId = (number: number) => `milestone:${number}`;

/** A person as the bundle keeps them, before their first release is known. */
export type PersonRow = Omit<GitHubBundlePerson, "releaseOrder">;
/** A milestone as the bundle keeps it, before its first release is known. */
export type MilestoneRow = Omit<GitHubBundleMilestone, "releaseOrder">;
/** A label as either API names it; REST sometimes sends its name alone. */
export type LabelRef = string | { name?: string; color?: string | null; description?: string | null };

/** A merged pull request as either API answered it, in the bundle's terms. */
export interface FetchedPull {
  number: number;
  title: string;
  url: string;
  mergedAt: string;
  /** Its merge commit's sha; "" when GitHub sent none. */
  mergeCommit: string;
  author?: PersonRow;
  assignees: PersonRow[];
  labels: LabelRef[];
  commenters: PersonRow[];
  /** The numbers of the issues of this repository it closes. */
  closes: number[];
  milestone?: MilestoneRow;
}

/** An issue as either API answered it, in the bundle's terms. */
export interface FetchedIssue {
  number: number;
  title: string;
  url: string;
  /** `open` or `closed`. */
  state: string;
  createdAt: string;
  closedAt?: string;
  comments: number;
  author?: PersonRow;
  assignees: PersonRow[];
  labels: LabelRef[];
  commenters: PersonRow[];
  milestone?: MilestoneRow;
  /** The numbers of the pull requests GitHub records closing it; REST can't say, so none. */
  closedBy: number[];
  /** The issues and pull requests of this repository GitHub recorded mentioning it; absent from REST, which can't say. */
  mentionedIn?: { issues: number[]; pulls: number[] };
}

/** GitHub sends a label as its name alone or as the label; either way, its name. */
const labelName = (label: LabelRef): string => (typeof label === "string" ? label : (label.name ?? ""));
const labelNamesOf = (labels: readonly LabelRef[]): string[] => labels.map(labelName).filter((name) => name !== "");

// GitHub's closing keywords (docs: "Linking a pull request to an issue"), then the issue as `#12`,
// `owner/repo#12` or its address.
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)|(?:([\w.-]+\/[\w.-]+))?#(\d+))/gi;

/**
 * The numbers of the issues a pull request's description closes in `fullName` (`owner/repo`), in
 * the order written, each once. A reference to another repository's issue is left out.
 */
export const closingIssueNumbers = (body: string | null | undefined, fullName: string): number[] => {
  const numbers: number[] = [];
  for (const match of (body ?? "").matchAll(CLOSING)) {
    const repository = match[1] ?? match[3];
    if (repository && repository.toLowerCase() !== fullName.toLowerCase()) continue;
    const number = Number(match[2] ?? match[4]);
    if (!numbers.includes(number)) numbers.push(number);
  }
  return numbers;
};

/** The issue or pull request number a comment is on, from its `issue_url`; `null` when it names none. */
export const commentedNumber = (issueUrl: string): number | null => {
  const number = /\/issues\/(\d+)$/.exec(issueUrl)?.[1];
  return number === undefined ? null : Number(number);
};

/** A repository's fields the bundle reads, as REST names them (GraphQL's are read into these). */
export type ListedRepository = Pick<Schemas["full-repository"], "full_name" | "description" | "html_url" | "stargazers_count">;
/** A release's fields the bundle reads, as REST names them (GraphQL's are read into these). */
export type ListedRelease = Pick<Schemas["release"], "tag_name" | "name" | "draft" | "prerelease" | "published_at" | "body" | "html_url">;

export const repositoryRecord = (
  repo: ListedRepository,
  fetchedAt: string,
): GitHubBundle["repository"][number] => ({
  id: `repo:${repo.full_name}`,
  name: repo.full_name,
  description: repo.description ?? "",
  url: repo.html_url,
  stars: repo.stargazers_count,
  fetchedAt,
});

/**
 * GitHub lists releases newest first; the bundle wants them oldest first, each pointing at the one
 * before. Drafts are not releases yet, so they are dropped. The Unreleased stand-in is added by the
 * caller ({@link unreleasedRecord}), since only it knows whether any pull request needs it.
 */
export const releaseRecords = (
  repoId: string,
  releasesNewestFirst: readonly ListedRelease[],
): GitHubBundleRelease[] => {
  const oldestFirst = releasesNewestFirst.filter((release) => !release.draft).reverse();
  return oldestFirst.map((release, index) => {
    const previous = oldestFirst[index - 1];
    return {
      id: `release:${release.tag_name}`,
      repository: repoId,
      ...(previous ? { previous: `release:${previous.tag_name}` } : {}),
      name: release.name || release.tag_name,
      tag: release.tag_name,
      releaseOrder: index + 1,
      ...(release.published_at ? { publishedAt: release.published_at } : {}),
      prerelease: release.prerelease,
      body: release.body ?? "",
      url: release.html_url,
    };
  });
};

export const unreleasedRecord = (
  repoId: string,
  previous: string | undefined,
  order: number,
  url: string,
): GitHubBundleRelease => ({
  id: UNRELEASED_ID,
  repository: repoId,
  ...(previous ? { previous } : {}),
  name: "Unreleased",
  tag: "",
  releaseOrder: order,
  prerelease: false,
  body: "",
  url,
});

/** A pull request as the list endpoint returns it. */
export type ListedPull = components["schemas"]["pull-request-simple"] & {
  /** Sent by the API though GitHub's 2026-03-10 description omits it (checked 2026-10-07); absent on some future version. */
  merge_commit_sha?: string | null;
};

/** A milestone as REST sends it on a pull request or an issue. */
export const milestoneRow = (milestone: NonNullable<Schemas["nullable-milestone"]>): MilestoneRow => ({
  id: milestoneId(milestone.number),
  name: milestone.title,
  number: milestone.number,
  state: milestone.state,
  ...(milestone.due_on ? { dueOn: milestone.due_on } : {}),
  description: milestone.description ?? "",
  url: milestone.html_url,
});

/**
 * A merged pull request from REST's listing; the caller only passes merged ones, so `merged_at` is
 * set. The issues it closes are read from its description, in `fullName` (`owner/repo`) only; its
 * commenters come from the repository's comments, so the caller passes them.
 */
export const fetchedRestPull = (pull: ListedPull, fullName = "", commenters: PersonRow[] = []): FetchedPull => ({
  number: pull.number,
  title: pull.title,
  url: pull.html_url,
  mergedAt: pull.merged_at ?? "",
  mergeCommit: pull.merge_commit_sha ?? "",
  ...(pull.user ? { author: personRecord(pull.user) } : {}),
  assignees: (pull.assignees ?? []).map(personRecord),
  labels: pull.labels,
  commenters,
  closes: fullName ? closingIssueNumbers(pull.body, fullName) : [],
  ...(pull.milestone ? { milestone: milestoneRow(pull.milestone) } : {}),
});

/** An issue from REST's listing; its commenters come from the repository's comments, so the caller passes them. */
export const fetchedRestIssue = (issue: Schemas["issue"], commenters: PersonRow[] = []): FetchedIssue => ({
  number: issue.number,
  title: issue.title,
  url: issue.html_url,
  state: issue.state,
  createdAt: issue.created_at,
  ...(issue.closed_at ? { closedAt: issue.closed_at } : {}),
  comments: issue.comments,
  ...(issue.user ? { author: personRecord(issue.user) } : {}),
  assignees: (issue.assignees ?? []).map(personRecord),
  labels: issue.labels,
  commenters,
  ...(issue.milestone ? { milestone: milestoneRow(issue.milestone) } : {}),
  closedBy: [],
});

const idsOf = (people: readonly PersonRow[]): string[] => people.map((person) => person.id);

/** A pull request's record, in the release the caller placed it in. */
export const pullRecordOf = (pull: FetchedPull, releaseId: string, releaseOrder: number): GitHubBundlePull => {
  const labelNames = labelNamesOf(pull.labels);
  return {
    id: pullId(pull.number),
    release: releaseId,
    ...(pull.author ? { author: pull.author.id } : {}),
    name: pull.title,
    number: pull.number,
    releaseOrder,
    mergedAt: pull.mergedAt,
    label: labelNames[0] ?? "",
    labels: labelNames.join(", "),
    url: pull.url,
    mergeCommit: pull.mergeCommit,
    commitsLoaded: false,
    assignees: idsOf(pull.assignees),
    commenters: idsOf(pull.commenters),
    labelIds: labelNames.map(labelId),
    closes: pull.closes.map(issueId),
    ...(pull.milestone ? { milestone: pull.milestone.id } : {}),
  };
};

/** An issue's record, in the release the caller placed it in. */
export const issueRecordOf = (issue: FetchedIssue, releaseId: string, releaseOrder: number): GitHubBundleIssue => {
  const labelNames = labelNamesOf(issue.labels);
  return {
    id: issueId(issue.number),
    release: releaseId,
    ...(issue.author ? { author: issue.author.id } : {}),
    name: issue.title,
    number: issue.number,
    releaseOrder,
    state: issue.state,
    createdAt: issue.createdAt,
    ...(issue.closedAt ? { closedAt: issue.closedAt } : {}),
    label: labelNames[0] ?? "",
    labels: labelNames.join(", "),
    comments: issue.comments,
    url: issue.url,
    assignees: idsOf(issue.assignees),
    commenters: idsOf(issue.commenters),
    labelIds: labelNames.map(labelId),
    ...(issue.milestone ? { milestone: issue.milestone.id } : {}),
    ...(issue.mentionedIn
      ? { mentionedInIssues: issue.mentionedIn.issues.map(issueId), mentionedInPulls: issue.mentionedIn.pulls.map(pullId) }
      : {}),
  };
};

/** A merged pull request from REST's listing, with no commenters yet (see {@link fetchedRestPull}). */
export const pullRecord = (pull: ListedPull, releaseId: string, releaseOrder: number, fullName = ""): GitHubBundlePull =>
  pullRecordOf(fetchedRestPull(pull, fullName), releaseId, releaseOrder);

/** An issue from REST's listing, with no commenters yet (see {@link fetchedRestIssue}). */
export const issueRecord = (issue: Schemas["issue"], releaseId: string, releaseOrder: number): GitHubBundleIssue =>
  issueRecordOf(fetchedRestIssue(issue), releaseId, releaseOrder);

/** A label, its page the repository's issues carrying it. Its `releaseOrder` is set by {@link withFirstOrders}. */
export const labelRecord = (
  label: { name: string; color?: string | null; description?: string | null },
  repositoryUrl: string,
): Omit<GitHubBundleLabel, "releaseOrder"> => ({
  id: labelId(label.name),
  name: label.name,
  color: label.color ?? "",
  description: label.description ?? "",
  url: `${repositoryUrl}/labels/${encodeURIComponent(label.name)}`,
});

/**
 * A pull request's commits. `author` links only a GitHub user; a commit whose git author has no
 * GitHub account (`author` null or empty) stays unlinked rather than inventing a person from the
 * git name.
 */
export const commitRecords = (
  pull: string,
  releaseOrder: number,
  commits: Schemas["commit"][],
): GitHubBundle["commits"] =>
  commits.map((commit) => ({
    id: `commit:${commit.sha}`,
    pull,
    ...(commit.author && "login" in commit.author ? { author: personId(commit.author.login) } : {}),
    name: commit.commit.message.split("\n")[0] ?? "",
    sha: commit.sha,
    releaseOrder,
    date: commit.commit.author?.date ?? commit.commit.committer?.date ?? "",
    url: commit.html_url,
  }));

export const personRecord = (
  user: Schemas["simple-user"],
): Omit<GitHubBundle["people"][number], "releaseOrder"> => ({
  id: personId(user.login),
  name: user.login,
  url: user.html_url,
  avatarUrl: user.avatar_url,
});

/** The people a pull request, issue or commit names: its author, assignees and commenters. */
const peopleOf = (record: { author?: string; assignees?: string[]; commenters?: string[] }): string[] => [
  ...(record.author ? [record.author] : []),
  ...(record.assignees ?? []),
  ...(record.commenters ?? []),
];

/**
 * Sets each person's, label's and milestone's `releaseOrder` to the first release they appear in,
 * over the pull requests, issues and commits that name them, and drops the ones nothing names.
 */
export const withFirstOrders = (bundle: GitHubBundle): GitHubBundle => {
  const firstOrder = new Map<string, number>();
  const note = (id: string, order: number) => {
    const seen = firstOrder.get(id);
    if (seen === undefined || order < seen) firstOrder.set(id, order);
  };
  for (const record of [...bundle.pulls, ...(bundle.issues ?? []), ...bundle.commits]) {
    for (const id of peopleOf(record)) note(id, record.releaseOrder);
    for (const id of "labelIds" in record ? (record.labelIds ?? []) : []) note(id, record.releaseOrder);
    if ("milestone" in record && record.milestone) note(record.milestone, record.releaseOrder);
  }
  const ordered = <T extends { id: string }>(records: readonly T[]): (T & { releaseOrder: number })[] =>
    records.flatMap((record) => {
      const releaseOrder = firstOrder.get(record.id);
      return releaseOrder === undefined ? [] : [{ ...record, releaseOrder }];
    });
  return {
    ...bundle,
    people: ordered(bundle.people),
    ...(bundle.labels ? { labels: ordered(bundle.labels) } : {}),
    ...(bundle.milestones ? { milestones: ordered(bundle.milestones) } : {}),
  };
};
