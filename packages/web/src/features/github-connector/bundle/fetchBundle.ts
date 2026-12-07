import type { GitHubBundle } from "@semantra/core";

import type { createGithubClient } from "../api/githubClient";
import { GithubNotFoundError } from "../api/githubFetch";
import type { components } from "../api/githubRest.types";
import { nextPageUrl, pages } from "../api/paginate";

import { assembleBundle } from "./assembleBundle";
import { PULL_SLACK_MS, type ReleaseWindow } from "./assignReleases";
import { readNewestGraphql } from "./fetchBundleGraphql";
import {
  commentedNumber,
  commitRecords,
  fetchedRestIssue,
  fetchedRestPull,
  type ListedPull,
  type PersonRow,
  personRecord,
  releaseRecords,
  repositoryRecord,
  UNRELEASED_ID,
  withFirstOrders,
} from "./flatten";

/**
 * Fetching a repository into a {@link GitHubBundle}: the repository, its newest releases, the
 * pull requests merged into each, the issues of those releases, their people (authors, assignees,
 * commenters) and labels, and, once asked for, a pull request's commits.
 * Every request goes through the one client (`createGithubClient`), so they are serial, ETag
 * cached and rate-limit aware; the flattening itself is the pure code in `flatten.ts`.
 *
 * With a token it goes over GraphQL instead (`graphql`, `fetchBundleGraphql.ts`); the REST fetch below
 * is the one without a token, and the exact one it stood for until 2026-10-08.
 *
 * A release's window is the commits GitHub's compare reports between it and the release before.
 * The oldest fetched release compares with the one before it when GitHub listed one, else it has
 * no window and takes everything merged up to its publication (`assignReleases.ts`).
 */

type Gh = ReturnType<typeof createGithubClient>;
type Release = components["schemas"]["release"];
type Commit = components["schemas"]["commit"];
type Comparison = components["schemas"]["commit-comparison"];
type Issue = components["schemas"]["issue"];
type IssueComment = components["schemas"]["issue-comment"];

export interface FetchBundleOptions {
  owner: string;
  repo: string;
  /** How many releases to fetch, newest first. 25 by default. */
  releaseLimit?: number;
  signal?: AbortSignal;
  onProgress?: (words: string) => void;
  /**
   * Place each pull request by GitHub's compare of each release with the one before (default), or
   * by merge date alone, which asks for no compare and reads at most
   * {@link INEXACT_PULL_PAGE_CAP} pages of pull requests: a client without a token has 60
   * requests an hour, and an exact fetch takes about one per release more.
   */
  exact?: boolean;
  /**
   * Fetch over GitHub's GraphQL API (`fetchBundleGraphql.ts`): a handful of requests, and what
   * GitHub records about issues (closing, mentions). Needs a token; `exact` is then implied.
   */
  graphql?: boolean;
}

const DEFAULT_RELEASE_LIMIT = 25;
/** Pages of pull requests read by a fetch that is not exact. */
const INEXACT_PULL_PAGE_CAP = 3;
const PER_PAGE = 100;
/** Pages of one compare before its window is given up for dates. */
const COMPARE_PAGE_CAP = 10;
/** Pages of pull requests read when nothing older than the oldest release bounds them. */
const UNBOUNDED_PULL_PAGE_CAP = 10;
/** Pages of issues, and of comments, read with a token; without one, {@link INEXACT_ISSUE_PAGE_CAP} and {@link INEXACT_COMMENT_PAGE_CAP}. */
const ISSUE_PAGE_CAP = 10;
const INEXACT_ISSUE_PAGE_CAP = 2;
const INEXACT_COMMENT_PAGE_CAP = 1;

/** The repository's owner and name, from the bundle's `owner/repo`. */
const repositoryOf = (bundle: GitHubBundle): { owner: string; repo: string } => {
  const fullName = bundle.repository[0]?.name ?? "";
  const slash = fullName.indexOf("/");
  if (slash <= 0) throw new Error("This GitHub Dataset does not say which repository it came from.");
  return { owner: fullName.slice(0, slash), repo: fullName.slice(slash + 1) };
};

/** Published releases (drafts are not releases yet), newest first, as many as `enough` asks for. */
const listReleases = async (
  gh: Gh,
  owner: string,
  repo: string,
  enough: (newestFirst: Release[]) => boolean,
  signal?: AbortSignal,
): Promise<Release[]> => {
  const first = await gh.client.GET("/repos/{owner}/{repo}/releases", {
    params: { path: { owner, repo }, query: { per_page: PER_PAGE } },
    signal,
  });
  const releases: Release[] = [];
  for await (const page of pages(first, gh.fetchPage, signal)) {
    releases.push(...page.filter((release) => !release.draft));
    if (enough(releases)) break;
  }
  return releases;
};

/**
 * The commits `base...head` holds, or `null` when GitHub can't say: a tag gone (404), a compare
 * it refuses (422, 5xx), or one longer than {@link COMPARE_PAGE_CAP} pages.
 */
const compareShas = async (
  gh: Gh,
  owner: string,
  repo: string,
  base: string,
  head: string,
  signal?: AbortSignal,
): Promise<ReadonlySet<string> | null> => {
  try {
    const first = await gh.client.GET("/repos/{owner}/{repo}/compare/{basehead}", {
      params: {
        path: { owner, repo, basehead: `${base}...${head}` },
        query: { per_page: PER_PAGE },
      },
      signal,
    });
    // The compare answers diffs and patches too; asked for JSON, it is the comparison.
    const comparison = first.data as Comparison | undefined;
    if (!comparison) return null;
    const shas = new Set(comparison.commits.map((commit) => commit.sha));
    // Compare answers one object per page, its `commits` the paged list, so `pages` (arrays) can't walk it.
    let next = nextPageUrl(first.response.headers.get("link"));
    for (let page = 1; next; page += 1) {
      if (page >= COMPARE_PAGE_CAP) return null;
      signal?.throwIfAborted();
      const response = await gh.fetchPage(next, signal);
      if (!response.ok) return null;
      const body = (await response.json()) as Comparison;
      for (const commit of body.commits) shas.add(commit.sha);
      next = nextPageUrl(response.headers.get("link"));
    }
    return shas;
  } catch (error) {
    if (error instanceof GithubNotFoundError) return null;
    throw error;
  }
};

/**
 * Merged pull requests, most recently updated first, until a page ends a while before `since` (a
 * pull request merged in a fetched release was updated at or after its merge; the while is
 * {@link PULL_SLACK_MS}). Without `since` every merged pull request belongs to the oldest release,
 * so only the page cap stops it.
 */
const listMergedPulls = async (
  gh: Gh,
  owner: string,
  repo: string,
  since: string | undefined,
  pageCap: number,
  signal?: AbortSignal,
): Promise<ListedPull[]> => {
  const first = await gh.client.GET("/repos/{owner}/{repo}/pulls", {
    params: {
      path: { owner, repo },
      query: {
        state: "closed",
        sort: "updated",
        direction: "desc",
        per_page: PER_PAGE,
      },
    },
    signal,
  });
  const stopBefore = since ? Date.parse(since) - PULL_SLACK_MS : undefined;
  const merged: ListedPull[] = [];
  let read = 0;
  for await (const page of pages(first, gh.fetchPage, signal)) {
    read += 1;
    merged.push(...(page as ListedPull[]).filter((pull) => pull.merged_at));
    const last = page.at(-1);
    const done =
      read >= pageCap || (stopBefore !== undefined && last !== undefined && Date.parse(last.updated_at) < stopBefore);
    if (done) break;
  }
  return merged;
};

/**
 * Every item of a listing GitHub may refuse, up to `pageCap` pages. A repository with its issues
 * turned off answers 410 (or 404): it has none, which is no failure of the fetch.
 */
const listUpTo = async <T>(
  gh: Gh,
  first: { data?: T[]; response: Response },
  pageCap: number,
  signal?: AbortSignal,
): Promise<T[]> => {
  if (!first.data && first.response.status === 410) return [];
  const items: T[] = [];
  let read = 0;
  for await (const page of pages(first, gh.fetchPage, signal)) {
    items.push(...page);
    read += 1;
    if (read >= pageCap) break;
  }
  return items;
};

/** Issues (GitHub lists pull requests among them; those are dropped) updated since `since`, most recently updated first. */
const listIssues = async (
  gh: Gh,
  owner: string,
  repo: string,
  since: string | undefined,
  pageCap: number,
  signal?: AbortSignal,
): Promise<Issue[]> => {
  try {
    const first = await gh.client.GET("/repos/{owner}/{repo}/issues", {
      params: {
        path: { owner, repo },
        query: { state: "all", sort: "updated", direction: "desc", per_page: PER_PAGE, ...(since ? { since } : {}) },
      },
      signal,
    });
    return (await listUpTo(gh, first, pageCap, signal)).filter((issue) => !issue.pull_request);
  } catch (error) {
    if (error instanceof GithubNotFoundError) return [];
    throw error;
  }
};

/** Comments on issues and pull requests alike, updated since `since`, most recently updated first. */
const listComments = async (
  gh: Gh,
  owner: string,
  repo: string,
  since: string | undefined,
  pageCap: number,
  signal?: AbortSignal,
): Promise<IssueComment[]> => {
  try {
    const first = await gh.client.GET("/repos/{owner}/{repo}/issues/comments", {
      params: {
        path: { owner, repo },
        query: { sort: "updated", direction: "desc", per_page: PER_PAGE, ...(since ? { since } : {}) },
      },
      signal,
    });
    return await listUpTo(gh, first, pageCap, signal);
  } catch (error) {
    if (error instanceof GithubNotFoundError) return [];
    throw error;
  }
};

interface BuildInput {
  owner: string;
  repo: string;
  /** The releases to read, newest first, drafts already dropped. */
  releases: Release[];
  /** The release before the oldest of `releases`, when GitHub listed one. */
  predecessor: Release | undefined;
  /** The bundle this one replaces, whose loaded commits carry over. */
  carry?: GitHubBundle;
  signal?: AbortSignal;
  onProgress?: (words: string) => void;
  /** See {@link FetchBundleOptions.exact}. */
  exact: boolean;
}

/** Read the repository and the given releases, place their merged pull requests, carry commits over. */
const buildBundle = async (gh: Gh, input: BuildInput): Promise<GitHubBundle> => {
  const { owner, repo, signal, onProgress } = input;
  const { data: repository, response } = await gh.client.GET("/repos/{owner}/{repo}", {
    params: { path: { owner, repo } },
    signal,
  });
  if (!repository) throw new Error(`GitHub request failed with status ${response.status}`);
  const repositoryRow = repositoryRecord(repository, new Date().toISOString());

  const releases = releaseRecords(repositoryRow.id, input.releases);
  const oldestFirst = [...input.releases].reverse();
  const windows: ReleaseWindow[] = [];
  for (const [index, release] of releases.entries()) {
    signal?.throwIfAborted();
    onProgress?.(`Placing pull requests in releases (${index + 1} of ${releases.length})`);
    const base = index === 0 ? input.predecessor?.tag_name : oldestFirst[index - 1]!.tag_name;
    windows.push({
      releaseId: release.id,
      releaseOrder: release.releaseOrder,
      commitShas: base && input.exact ? await compareShas(gh, owner, repo, base, release.tag, signal) : null,
      ...(release.publishedAt ? { publishedAt: release.publishedAt } : {}),
    });
  }

  onProgress?.("Fetching pull requests");
  const since = input.predecessor?.published_at ?? undefined;
  // Bounded by the release before the window, an exact fetch reads until it passes it; unbounded,
  // or not exact, the cap stops it.
  const pageCap = input.exact ? (since ? Number.POSITIVE_INFINITY : UNBOUNDED_PULL_PAGE_CAP) : INEXACT_PULL_PAGE_CAP;
  const listed = await listMergedPulls(gh, owner, repo, since, pageCap, signal);

  onProgress?.("Fetching issues");
  // Issues and comments of the window, as the pull requests are: updated since a while before the
  // release that bounds it.
  const windowStart = since === undefined ? undefined : new Date(Date.parse(since) - PULL_SLACK_MS).toISOString();
  const issuePageCap = input.exact ? ISSUE_PAGE_CAP : INEXACT_ISSUE_PAGE_CAP;
  const listedIssues = await listIssues(gh, owner, repo, windowStart, issuePageCap, signal);
  const commentPageCap = input.exact ? ISSUE_PAGE_CAP : INEXACT_COMMENT_PAGE_CAP;
  const comments = await listComments(gh, owner, repo, windowStart, commentPageCap, signal);

  // Who commented on what, by number: pull requests and issues share GitHub's numbering.
  const commenters = new Map<number, PersonRow[]>();
  for (const comment of comments) {
    const number = commentedNumber(comment.issue_url);
    if (number === null || !comment.user) continue;
    const person = personRecord(comment.user);
    const already = commenters.get(number) ?? [];
    if (!already.some((known) => known.id === person.id)) commenters.set(number, [...already, person]);
  }

  return assembleBundle({
    repository: repositoryRow,
    releases,
    windows,
    ...(since ? { since } : {}),
    pulls: listed.map((pull) => fetchedRestPull(pull, repositoryRow.name, commenters.get(pull.number))),
    issues: listedIssues.map((issue) => fetchedRestIssue(issue, commenters.get(issue.number))),
    ...(input.carry ? { carry: input.carry } : {}),
  });
};

/** Read the newest `count` of the releases GitHub lists, the one after them bounding the oldest's window. */
const readNewest = async (
  gh: Gh,
  options: {
    owner: string;
    repo: string;
    signal?: AbortSignal;
    onProgress?: (words: string) => void;
    exact?: boolean;
    graphql?: boolean;
  },
  /** How many to read; `undefined` while it can't tell yet and GitHub may list more (`complete` false). */
  count: (newestFirst: readonly { tag_name: string }[], complete: boolean) => number | undefined,
  carry?: GitHubBundle,
  /** Over GraphQL: how many of the newest releases the bundle holds already, beyond which the commit budget applies. */
  held?: (newestFirst: readonly { tag_name: string }[]) => number,
): Promise<GitHubBundle> => {
  const { owner, repo, signal, onProgress, exact = true } = options;
  if (options.graphql) {
    return readNewestGraphql(gh, { owner, repo, ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}) }, count, held, carry);
  }
  onProgress?.("Fetching releases");
  // Listed until one more than needed: the release before the oldest, which bounds its window.
  const listed = await listReleases(
    gh,
    owner,
    repo,
    (releases) => {
      const needed = count(releases, false);
      return needed !== undefined && releases.length > needed;
    },
    signal,
  );
  const needed = count(listed, true) ?? listed.length;
  return buildBundle(gh, {
    owner,
    repo,
    releases: listed.slice(0, needed),
    predecessor: listed[needed],
    ...(carry ? { carry } : {}),
    signal,
    onProgress,
    exact,
  });
};

const limitOf = (options: { releaseLimit?: number }): number =>
  Math.max(1, Math.floor(options.releaseLimit ?? DEFAULT_RELEASE_LIMIT));

/** Connect: the repository's newest `releaseLimit` releases and what was merged into them. */
export const fetchRepositoryBundle = (gh: Gh, options: FetchBundleOptions): Promise<GitHubBundle> => {
  const limit = limitOf(options);
  return readNewest(gh, options, () => limit);
};

/** The bundle's tagged releases (Unreleased is not one). */
const taggedReleases = (bundle: GitHubBundle) => bundle.releases.filter((release) => release.id !== UNRELEASED_ID);

/** Fetch again: as many of the newest releases as the bundle has, keeping the commits loaded. */
export const refreshBundle = (
  gh: Gh,
  bundle: GitHubBundle,
  signal?: AbortSignal,
  options: Pick<FetchBundleOptions, "exact" | "graphql" | "onProgress"> = {},
): Promise<GitHubBundle> => {
  const count = Math.max(1, taggedReleases(bundle).length);
  return readNewest(gh, { ...repositoryOf(bundle), ...options, ...(signal ? { signal } : {}) }, () => count, bundle);
};

/**
 * Load older: `releaseLimit` more releases before the bundle's oldest, every window read again and
 * `releaseOrder` numbered afresh from the new oldest, keeping the commits loaded. Releases published
 * since the bundle was fetched come along too: the set always runs up to the newest. Over GraphQL,
 * the older ones are cut to the commit budget as connecting cuts the newest (at least one comes).
 */
export const fetchOlderReleases = (
  gh: Gh,
  bundle: GitHubBundle,
  options: Omit<FetchBundleOptions, "owner" | "repo"> = {},
): Promise<GitHubBundle> => {
  const limit = limitOf(options);
  const tagged = taggedReleases(bundle);
  const oldestTag = tagged.reduce<(typeof tagged)[number] | undefined>(
    (oldest, release) => (oldest && oldest.releaseOrder <= release.releaseOrder ? oldest : release),
    undefined,
  )?.tag;
  const heldUpTo = (newestFirst: readonly { tag_name: string }[]) => newestFirst.findIndex((release) => release.tag_name === oldestTag);
  return readNewest(
    gh,
    { ...repositoryOf(bundle), ...options },
    (newestFirst, complete) => {
      const at = heldUpTo(newestFirst);
      if (at >= 0) return at + 1 + limit;
      // The oldest is gone from GitHub (its release deleted): count from the newest instead.
      return complete ? tagged.length + limit : undefined;
    },
    bundle,
    // What the bundle held runs to its oldest; the commit budget is for the releases before it.
    (newestFirst) => {
      const at = heldUpTo(newestFirst);
      return at >= 0 ? at + 1 : tagged.length;
    },
  );
};

/**
 * A pull request's commits, into the bundle in place of any it had (asking twice changes nothing),
 * their authors among its people. A commit already in the bundle under another pull request (the
 * same commit in two) stays where it was, so no id is read twice.
 */
export const fetchPullCommits = async (
  gh: Gh,
  bundle: GitHubBundle,
  pullId: string,
  signal?: AbortSignal,
): Promise<GitHubBundle> => {
  const pull = bundle.pulls.find((candidate) => candidate.id === pullId);
  if (!pull) throw new Error(`Pull request ${pullId} is not in this Dataset.`);
  const { owner, repo } = repositoryOf(bundle);
  const first = await gh.client.GET("/repos/{owner}/{repo}/pulls/{pull_number}/commits", {
    params: {
      path: { owner, repo, pull_number: pull.number },
      query: { per_page: PER_PAGE },
    },
    signal,
  });
  const fetched: Commit[] = [];
  for await (const page of pages(first, gh.fetchPage, signal)) fetched.push(...page);

  const others = bundle.commits.filter((commit) => commit.pull !== pullId);
  const elsewhere = new Set(others.map((commit) => commit.id));
  const own = commitRecords(pullId, pull.releaseOrder, fetched).filter((commit) => !elsewhere.has(commit.id));

  const people = new Map(bundle.people.map((person) => [person.id, person]));
  for (const commit of fetched) {
    if (!commit.author || !("login" in commit.author)) continue;
    // `login` tells a GitHub user from the empty object GitHub sends for an unknown author.
    const person = personRecord(commit.author as components["schemas"]["simple-user"]);
    // Its order is set by `withFirstOrders` below.
    if (!people.has(person.id)) people.set(person.id, { ...person, releaseOrder: 0 });
  }

  return withFirstOrders({
    ...bundle,
    pulls: bundle.pulls.map((candidate) =>
      candidate.id === pullId ? { ...candidate, commitsLoaded: true } : candidate,
    ),
    people: [...people.values()],
    commits: [...others, ...own],
  });
};
