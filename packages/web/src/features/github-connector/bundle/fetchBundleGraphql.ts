import type { GitHubBundle } from "@semantra/core";

import type { createGithubClient } from "../api/githubClient";
import { GithubNotFoundError } from "../api/githubFetch";
import { GithubGraphqlError, type GraphqlError } from "../api/githubGraphql";

import { assembleBundle } from "./assembleBundle";
import { PULL_SLACK_MS, type ReleaseWindow } from "./assignReleases";
import { type ListedRelease, releaseRecords, repositoryRecord } from "./flatten";
import { fetchedGraphqlIssue, fetchedGraphqlPull, graphqlRelease, graphqlRepository } from "./flattenGraphql";
import {
  type Connection,
  type GqlIssue,
  type GqlPull,
  type GqlRepository,
  type GqlWindowPage,
  ISSUES_QUERY,
  type IssuesAnswer,
  PULLS_QUERY,
  type PullsAnswer,
  RELEASES_QUERY,
  type ReleasesAnswer,
  SEARCH_PULLS_QUERY,
  type SearchCountsAnswer,
  searchCountsQuery,
  type SearchPullsAnswer,
  type WindowPageAsk,
  windowsQuery,
  type WindowsAnswer,
} from "./graphqlQueries";

/**
 * Fetching a repository into a {@link GitHubBundle} over GitHub's GraphQL API, which needs a token
 * (there is no GraphQL without one). The same bundle REST's fetch makes (`fetchBundle.ts`), and more
 * of what GitHub records: the issues a pull request closes by its own record, what mentions an
 * issue, milestones. In a handful of requests, serial like every other (GitHub's GraphQL allows 60
 * s of its time a minute, and one page here takes 1 to 6):
 *
 * 1. the repository and its releases;
 * 2. every release window's first page and size, as aliased `compare`s, in one request; then the
 *    rest of every window in one more, its pages asked by offset (see {@link offsetCursor});
 * 3. the pull requests merged since a day before the earliest merge on GitHub in the windows read
 *    ({@link listingStart}), found by search, 100 a page;
 * 4. issues updated in the window, 50 a page with their cross-references.
 *
 * Big repositories are read whole, release by release: the newest releases are kept while their
 * windows hold at most {@link COMMIT_BUDGET} commits (always one more than the bundle held),
 * and Load older brings the next ones under the same budget (owner, 2026-10-08).
 */

type Gh = ReturnType<typeof createGithubClient>;

/** Commits the windows of the releases read may hold together; past it, older releases wait for Load older. */
export const COMMIT_BUDGET = 3000;
/** A window longer than this is placed by date, its commits never fetched. */
export const WINDOW_COMMIT_CAP = 5000;
const COMMIT_PAGE = 100;
/** Window pages asked in one request. */
const WINDOW_ALIASES = 50;
const RELEASE_PAGE = 100;
const PULL_PAGE = 100;
/** 100 issues with their timelines trip GitHub's resource limits on a busy repository (react). */
const ISSUE_PAGE = 50;
/** The smallest page a page GitHub found too costly is halved down to. */
const MIN_PAGE = 10;
/** Pages of pull requests read, found by merge date; and listed by update when no release bounds the window. */
const PULL_PAGE_CAP = 40;
const UNBOUNDED_PULL_PAGE_CAP = 10;
/** The most results GitHub's search answers for one query. */
const SEARCH_LIMIT = 1000;
/** Searches counted in one request. */
const COUNT_ALIASES = 50;
const ISSUE_PAGE_CAP = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

const present = <T>(nodes: readonly (T | null)[] | null | undefined): T[] => (nodes ?? []).filter((node): node is T => node !== null);

/**
 * How many of the newest releases to read: the `held` ones the bundle has already and at least one
 * more, then more while the windows beyond the held ones hold at most `budget` commits together.
 */
export const releasesWithinBudget = (sizesNewestFirst: readonly number[], held: number, budget = COMMIT_BUDGET): number => {
  let kept = Math.min(sizesNewestFirst.length, Math.max(0, held) + 1);
  let used = sizesNewestFirst.slice(Math.max(0, held), kept).reduce((sum, size) => sum + size, 0);
  while (kept < sizesNewestFirst.length && used + sizesNewestFirst[kept]! <= budget) {
    used += sizesNewestFirst[kept]!;
    kept += 1;
  }
  return kept;
};

/**
 * GitHub's cursor for a page of a compare's commits: the offset in base64, without padding (`MTAw`
 * is 100; checked 2026-10-08). Not documented, so every page asked this way is checked against the
 * cursor GitHub hands back, and a window that doesn't match is paged the documented way.
 */
export const offsetCursor = (offset: number): string => btoa(String(offset)).replace(/=+$/, "");

/**
 * Where the listings of pull requests and issues (most recently updated first) may stop: a day
 * before the earliest merge on GitHub in the windows read (`mergedOnGithub`), since one merged
 * before the release that bounds the windows (`since`) can still ship in them. Never before the month's slack REST
 * reads ({@link PULL_SLACK_MS}), the bound when no merge on GitHub says better, nor after `since`.
 * `undefined` when no release bounds the windows: then only page caps stop the listings.
 */
export const listingStart = (since: string | undefined, mergedOnGithub: number | undefined): number | undefined => {
  if (since === undefined) return undefined;
  const bound = Date.parse(since);
  if (mergedOnGithub === undefined) return bound - PULL_SLACK_MS;
  return Math.min(bound, Math.max(bound - PULL_SLACK_MS, mergedOnGithub - DAY_MS));
};

interface WindowPair {
  base: string;
  head: string;
}

/** Pages of windows, as many as asked, `WINDOW_ALIASES` to a request; `null` where GitHub had none. */
const askWindows = async (
  gh: Gh,
  owner: string,
  repo: string,
  asks: readonly WindowPageAsk[],
  signal?: AbortSignal,
): Promise<(GqlWindowPage | null)[]> => {
  const pages: (GqlWindowPage | null)[] = [];
  for (let start = 0; start < asks.length; start += WINDOW_ALIASES) {
    const chunk = asks.slice(start, start + WINDOW_ALIASES);
    const { query, variables } = windowsQuery(chunk);
    try {
      const answer = await gh.graphql<WindowsAnswer>(query, { owner, name: repo, ...variables }, signal);
      chunk.forEach((_, index) => pages.push(answer.data?.repository[`w${index}`]?.compare?.commits ?? null));
    } catch (error) {
      // A compare GitHub refuses whole: these windows are placed by date.
      if (!(error instanceof GithubGraphqlError)) throw error;
      chunk.forEach(() => pages.push(null));
    }
  }
  return pages;
};

const oidsOf = (page: GqlWindowPage): string[] => present(page.nodes).map((node) => node.oid);

/** GitHub's own headline for a squash merge (`Title (#12)`) or a merge commit (`Merge pull request #12 from ...`). */
const MERGE_HEADLINE = /\(#\d+\)$|^Merge pull request #\d+/;

/**
 * When the earliest merge on GitHub among these commits landed: a commit GitHub committed, under
 * the headline it writes for a squash or a merge (GitHub also commits for agents and the "Update
 * branch" button on a branch, long before any merge, checked on vscode 2026-10-08). `undefined`
 * when there is none, such as a repository merging by rebase.
 */
const earliestMergeOnGithub = (pages: readonly (GqlWindowPage | null)[]): number | undefined => {
  let earliest: number | undefined;
  for (const page of pages) {
    for (const commit of present(page?.nodes)) {
      if (commit.committer?.name !== "GitHub" || !MERGE_HEADLINE.test(commit.messageHeadline)) continue;
      const at = Date.parse(commit.committedDate);
      if (!Number.isNaN(at) && (earliest === undefined || at < earliest)) earliest = at;
    }
  }
  return earliest;
};

/** A window paged the documented way, from where its first page ended. */
const pageWindowByCursor = async (
  gh: Gh,
  owner: string,
  repo: string,
  pair: WindowPair,
  first: GqlWindowPage,
  signal?: AbortSignal,
): Promise<{ shas: Set<string>; pages: (GqlWindowPage | null)[] }> => {
  const shas = new Set(oidsOf(first));
  const pages: (GqlWindowPage | null)[] = [];
  let page: GqlWindowPage | null = first;
  for (let read = 1; page?.pageInfo.hasNextPage && page.pageInfo.endCursor; read += 1) {
    if (read > WINDOW_COMMIT_CAP / COMMIT_PAGE) break;
    signal?.throwIfAborted();
    [page] = await askWindows(gh, owner, repo, [{ ...pair, after: page.pageInfo.endCursor }], signal);
    pages.push(page ?? null);
    for (const oid of page ? oidsOf(page) : []) shas.add(oid);
  }
  return { shas, pages };
};

/**
 * Every commit of each window, from its first page: the remaining pages of all of them asked at
 * once by offset, each checked against the cursor GitHub hands back. `null` for a window GitHub
 * could not compare or longer than {@link WINDOW_COMMIT_CAP}: placed by date. With them, when the
 * earliest merge on GitHub among them landed.
 */
const windowCommits = async (
  gh: Gh,
  owner: string,
  repo: string,
  pairs: readonly (WindowPair | null)[],
  firsts: readonly (GqlWindowPage | null)[],
  signal?: AbortSignal,
): Promise<{ shas: (ReadonlySet<string> | null)[]; mergedOnGithub: number | undefined }> => {
  const asks: WindowPageAsk[] = [];
  const asked: { window: number; offset: number }[] = [];
  pairs.forEach((pair, window) => {
    const first = firsts[window];
    if (!pair || !first?.pageInfo.hasNextPage) return;
    const total = first.totalCount ?? 0;
    if (total > WINDOW_COMMIT_CAP) return;
    for (let offset = oidsOf(first).length; offset < total; offset += COMMIT_PAGE) {
      asks.push({ ...pair, after: offsetCursor(offset) });
      asked.push({ window, offset });
    }
  });
  const rest = asks.length > 0 ? await askWindows(gh, owner, repo, asks, signal) : [];

  const shas = pairs.map((pair, window) => {
    const first = firsts[window];
    return pair && first && (first.totalCount ?? 0) <= WINDOW_COMMIT_CAP ? new Set(oidsOf(first)) : null;
  });
  const mismatched = new Set<number>();
  rest.forEach((page, index) => {
    const { window, offset } = asked[index]!;
    const oids = page ? oidsOf(page) : [];
    if (!page || page.pageInfo.endCursor !== offsetCursor(offset + oids.length)) mismatched.add(window);
    for (const oid of oids) shas[window]?.add(oid);
  });
  for (const [window, set] of shas.entries()) {
    const first = firsts[window];
    if (set && first && set.size < (first.totalCount ?? 0)) mismatched.add(window);
  }
  const read = [...firsts.filter((_, window) => shas[window] !== null), ...rest];
  for (const window of mismatched) {
    signal?.throwIfAborted();
    const paged = await pageWindowByCursor(gh, owner, repo, pairs[window]!, firsts[window]!, signal);
    shas[window] = paged.shas;
    read.push(...paged.pages);
  }
  return { shas, mergedOnGithub: earliestMergeOnGithub(read) };
};

/** GitHub gave up on the query: past its ten seconds (502), or its gateway did (504). */
const timedOut = (error: unknown): boolean => error instanceof GithubGraphqlError && (error.status === 502 || error.status === 504);

/**
 * Pages of a connection, until GitHub has no more or `pageCap` pages were read. A page GitHub found
 * too costly (`RESOURCE_LIMITS_EXCEEDED`) or too slow (a 502 past its ten seconds) is asked again at
 * half the size, down to {@link MIN_PAGE}.
 */
async function* connectionPages<T>(
  ask: (first: number, after: string | null) => Promise<{ connection: Connection<T> | null | undefined; errors: GraphqlError[] }>,
  size: number,
  pageCap: number,
): AsyncGenerator<T[]> {
  let after: string | null = null;
  let first = size;
  for (let read = 0; read < pageCap; ) {
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask(first, after);
    } catch (error) {
      if (first > MIN_PAGE && timedOut(error)) {
        first = Math.max(MIN_PAGE, Math.ceil(first / 2));
        continue;
      }
      throw error;
    }
    const { connection, errors } = answer;
    if (first > MIN_PAGE && errors.some((error) => error.type === "RESOURCE_LIMITS_EXCEEDED")) {
      first = Math.max(MIN_PAGE, Math.ceil(first / 2));
      continue;
    }
    if (!connection) return;
    read += 1;
    yield present(connection.nodes);
    if (!connection.pageInfo.hasNextPage || !connection.pageInfo.endCursor) return;
    after = connection.pageInfo.endCursor;
  }
}

/** A time as search reads it, to the second. */
const searchTime = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Search for the pull requests of `fullName` merged from `from` to `to` (both included; open-ended without `to`). */
export const mergedSearch = (fullName: string, from: number, to?: number): string =>
  `repo:${fullName} is:pr is:merged merged:${searchTime(from)}..${to === undefined ? "*" : searchTime(to)} sort:created-asc`;

interface DateRange {
  from: number;
  /** Open-ended when absent. */
  to?: number;
}

/**
 * The ranges of merge dates, from `from` on, that together hold every pull request merged since and
 * each no more than search answers ({@link SEARCH_LIMIT}): halved until they fit, every count of a
 * round asked in one request. With how many each holds.
 */
const searchRanges = async (
  gh: Gh,
  fullName: string,
  from: number,
  signal?: AbortSignal,
): Promise<{ range: DateRange; count: number }[]> => {
  const now = Date.now();
  const ranges: { range: DateRange; count: number }[] = [];
  let pending: DateRange[] = [{ from }];
  for (let depth = 0; pending.length > 0; depth += 1) {
    const counts: number[] = [];
    for (let start = 0; start < pending.length; start += COUNT_ALIASES) {
      const chunk = pending.slice(start, start + COUNT_ALIASES);
      const { query, variables } = searchCountsQuery(chunk.map((range) => mergedSearch(fullName, range.from, range.to)));
      const answer = await gh.graphql<SearchCountsAnswer>(query, variables, signal);
      chunk.forEach((_, index) => counts.push(answer.data?.[`c${index}`]?.issueCount ?? 0));
    }
    const next: DateRange[] = [];
    pending.forEach((range, index) => {
      const count = counts[index] ?? 0;
      const end = range.to ?? now;
      // A range that fits, or one too short to halve (a second), is read as it is.
      if (count <= SEARCH_LIMIT || depth >= 12 || end - range.from < 2000) {
        if (count > 0) ranges.push({ range, count });
        return;
      }
      const middle = Math.floor((range.from + end) / 2000) * 1000;
      next.push({ from: range.from, to: middle }, { from: middle + 1000, ...(range.to === undefined ? {} : { to: range.to }) });
    });
    pending = next;
  }
  return ranges.sort((a, b) => a.range.from - b.range.from);
};

/**
 * Every pull request of `fullName` merged since `from`, by search: a listing by last update would
 * hold every old pull request a bot touched since (vscode's lock bot touches each a month after it
 * closes), so it can't stop at the window.
 */
const searchMergedPulls = async (
  gh: Gh,
  fullName: string,
  from: number,
  onProgress?: (words: string) => void,
  signal?: AbortSignal,
): Promise<GqlPull[]> => {
  const ranges = await searchRanges(gh, fullName, from, signal);
  const total = ranges.reduce((sum, { count }) => sum + count, 0);
  const pulls = new Map<number, GqlPull>();
  let read = 0;
  for (const { range } of ranges) {
    const q = mergedSearch(fullName, range.from, range.to);
    for await (const page of connectionPages(
      async (first, after) => {
        const answer = await gh.graphql<SearchPullsAnswer>(SEARCH_PULLS_QUERY, { q, first, after }, signal);
        return { connection: answer.data?.search, errors: answer.errors };
      },
      PULL_PAGE,
      PULL_PAGE_CAP - read,
    )) {
      read += 1;
      for (const found of page) if (typeof found.number === "number") pulls.set(found.number, found as GqlPull);
      onProgress?.(`Fetching pull requests (${pulls.size} of ${total})`);
    }
    if (read >= PULL_PAGE_CAP) break;
  }
  return [...pulls.values()];
};

/** Merged pull requests, most recently updated first, as many as {@link UNBOUNDED_PULL_PAGE_CAP} pages hold: no release bounds them. */
const listRecentPulls = async (
  gh: Gh,
  owner: string,
  repo: string,
  onProgress?: (words: string) => void,
  signal?: AbortSignal,
): Promise<GqlPull[]> => {
  const pulls: GqlPull[] = [];
  for await (const page of connectionPages(
    async (first, after) => {
      const answer = await gh.graphql<PullsAnswer>(PULLS_QUERY, { owner, name: repo, first, after }, signal);
      return { connection: answer.data?.repository.pullRequests, errors: answer.errors };
    },
    PULL_PAGE,
    UNBOUNDED_PULL_PAGE_CAP,
  )) {
    pulls.push(...page);
    onProgress?.(`Fetching pull requests (${pulls.length} so far)`);
  }
  return pulls;
};

/** The repository and its published releases (drafts are not releases yet), newest first, as many as `enough` asks for. */
const listReleases = async (
  gh: Gh,
  owner: string,
  repo: string,
  enough: (newestFirst: ListedRelease[]) => boolean,
  signal?: AbortSignal,
): Promise<{ repository: GqlRepository; releases: ListedRelease[] }> => {
  let repository: GqlRepository | undefined;
  const releases: ListedRelease[] = [];
  const pages = connectionPages(
    async (first, after) => {
      const answer = await gh.graphql<ReleasesAnswer>(RELEASES_QUERY, { owner, name: repo, first, after }, signal);
      const data = answer.data?.repository;
      if (!data) throw new GithubNotFoundError();
      repository ??= data;
      return { connection: data.releases, errors: answer.errors };
    },
    RELEASE_PAGE,
    Number.POSITIVE_INFINITY,
  );
  for await (const page of pages) {
    releases.push(...page.filter((release) => !release.isDraft).map(graphqlRelease));
    if (enough(releases)) break;
  }
  if (!repository) throw new GithubNotFoundError();
  return { repository, releases };
};

export interface ReadGraphqlOptions {
  owner: string;
  repo: string;
  signal?: AbortSignal;
  onProgress?: (words: string) => void;
}

/**
 * Read the newest releases `count` asks for (the one after them bounding the oldest's window),
 * cut to the commit budget beyond the `held` newest ones the bundle had (none: connect and refresh),
 * with what was merged and opened in them, carrying `carry`'s loaded commits over.
 */
export const readNewestGraphql = async (
  gh: Gh,
  options: ReadGraphqlOptions,
  count: (newestFirst: ListedRelease[], complete: boolean) => number | undefined,
  held: (newestFirst: ListedRelease[]) => number = () => 0,
  carry?: GitHubBundle,
): Promise<GitHubBundle> => {
  const { owner, repo, signal, onProgress } = options;
  onProgress?.("Fetching releases");
  const { repository, releases: listed } = await listReleases(
    gh,
    owner,
    repo,
    (releases) => {
      const needed = count(releases, false);
      return needed !== undefined && releases.length > needed;
    },
    signal,
  );
  const needed = Math.min(listed.length, count(listed, true) ?? listed.length);

  onProgress?.("Placing pull requests in releases");
  // Window i (newest first) runs from the release after it in GitHub's list to it.
  const pairs = listed.slice(0, needed).map((release, index): WindowPair | null => {
    const base = listed[index + 1];
    return base ? { base: base.tag_name, head: release.tag_name } : null;
  });
  const firsts = await askWindows(
    gh,
    owner,
    repo,
    pairs.flatMap((pair) => (pair ? [pair] : [])),
    signal,
  ).then((pages) => {
    let next = 0;
    return pairs.map((pair) => (pair ? (pages[next++] ?? null) : null));
  });
  const kept = releasesWithinBudget(
    firsts.map((page) => page?.totalCount ?? 0),
    Math.min(held(listed), needed),
  );
  const { shas: shasNewestFirst, mergedOnGithub } = await windowCommits(
    gh,
    owner,
    repo,
    pairs.slice(0, kept),
    firsts.slice(0, kept),
    signal,
  );

  const repositoryRow = repositoryRecord(graphqlRepository(repository), new Date().toISOString());
  const releases = releaseRecords(repositoryRow.id, listed.slice(0, kept));
  const windows: ReleaseWindow[] = releases.map((release, index) => ({
    releaseId: release.id,
    releaseOrder: release.releaseOrder,
    commitShas: shasNewestFirst[kept - 1 - index] ?? null,
    ...(release.publishedAt ? { publishedAt: release.publishedAt } : {}),
  }));
  const since = listed[kept]?.published_at ?? undefined;
  const windowStart = listingStart(since, mergedOnGithub);

  onProgress?.("Fetching pull requests");
  const pulls =
    windowStart === undefined
      ? await listRecentPulls(gh, owner, repo, onProgress, signal)
      : await searchMergedPulls(gh, repositoryRow.name, windowStart, onProgress, signal);

  onProgress?.("Fetching issues");
  const issues: GqlIssue[] = [];
  // Issues GitHub refuses this token (`FORBIDDEN` on them, not on the repository) read as none.
  for await (const page of connectionPages(
    async (first, after) => {
      const answer = await gh.graphql<IssuesAnswer>(
        ISSUES_QUERY,
        { owner, name: repo, first, after, since: windowStart === undefined ? null : new Date(windowStart).toISOString() },
        signal,
      );
      return { connection: answer.data?.repository.issues, errors: answer.errors };
    },
    ISSUE_PAGE,
    ISSUE_PAGE_CAP,
  )) {
    signal?.throwIfAborted();
    issues.push(...page);
    onProgress?.(`Fetching issues (${issues.length} so far)`);
  }

  return assembleBundle({
    repository: repositoryRow,
    releases,
    windows,
    ...(since ? { since } : {}),
    pulls: pulls.filter((pull) => pull.mergedAt).map((pull) => fetchedGraphqlPull(pull, repositoryRow.name)),
    issues: issues.map((issue) => fetchedGraphqlIssue(issue, repositoryRow.name)),
    ...(carry ? { carry } : {}),
  });
};
