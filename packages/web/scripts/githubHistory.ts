/**
 * A repository's whole release and pull request history, read through the `gh` CLI, written as the
 * bundle the GitHub Ready mapping reads (`GitHubBundle`). Drop the file on the app: it opens as a
 * GitHub Dataset, the same as connecting the repository, private ones included, since `gh` signs
 * in with your own token.
 *
 *   pnpm --filter web exec tsx scripts/githubHistory.ts owner/repo [--out file.github.json]
 *
 * Unlike the Connector, which reads the newest releases under a commit budget, this reads all of
 * them, every merged pull request and every issue. Each pull request is placed in the release whose
 * window (GitHub's compare of its tag with the previous one) holds its merge commit, and releases
 * are ordered and dated by their tag's commit: a repository whose releases were published in one
 * batch long after their tags (the monorepo's 104 on 2026-08-11) would otherwise land every pull
 * request in its oldest release.
 *
 * Pull request commits are not read (the app loads them when a pull request is expanded).
 */

import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { promisify } from "node:util";

import type { GitHubBundle } from "@semantra/core";

import { assembleBundle } from "../src/features/github-connector/bundle/assembleBundle";
import type { ReleaseWindow } from "../src/features/github-connector/bundle/assignReleases";
import { releaseRecords, repositoryRecord } from "../src/features/github-connector/bundle/flatten";
import {
  fetchedGraphqlIssue,
  fetchedGraphqlPull,
  graphqlRelease,
  graphqlRepository,
} from "../src/features/github-connector/bundle/flattenGraphql";
import {
  type Connection,
  type GqlIssue,
  type GqlPull,
  type GqlRelease,
  type GqlRepository,
  type GqlWindowPage,
  ISSUES_QUERY,
  type IssuesAnswer,
  PULLS_QUERY,
  type PullsAnswer,
  type WindowPageAsk,
  windowsQuery,
  type WindowsAnswer,
} from "../src/features/github-connector/bundle/graphqlQueries";

const run = promisify(execFile);

interface GraphqlError {
  type?: string;
  message: string;
}

/** One GraphQL request through `gh api`, its body on stdin so variables keep their types. */
const gh = async <T>(query: string, variables: Record<string, unknown>): Promise<{ data?: T; errors: GraphqlError[] }> => {
  const child = run("gh", ["api", "graphql", "--input", "-"], { maxBuffer: 512 * 1024 * 1024 });
  child.child.stdin?.end(JSON.stringify({ query, variables }));
  let stdout: string;
  try {
    ({ stdout } = await child);
  } catch (error) {
    // `gh api` exits non-zero on GraphQL errors too, the answer still on stdout.
    const failed = error as { stdout?: string; stderr?: string };
    if (!failed.stdout?.trim().startsWith("{")) throw new Error(`gh api graphql failed: ${failed.stderr ?? String(error)}`);
    stdout = failed.stdout;
  }
  const answer = JSON.parse(stdout) as { data?: T; errors?: GraphqlError[] };
  return { ...(answer.data ? { data: answer.data } : {}), errors: answer.errors ?? [] };
};

const present = <T>(nodes: readonly (T | null)[] | null | undefined): T[] => (nodes ?? []).filter((node): node is T => node !== null);

const timedOut = (error: unknown) => error instanceof Error && /\b(502|504)\b|timeout|unexpected end of JSON|stream error/i.test(error.message);

/** Every page of a connection; a page GitHub found too costly or too slow is asked again at half the size. */
const allPages = async <T>(
  ask: (first: number, after: string | null) => Promise<{ connection: Connection<T> | null | undefined; errors: GraphqlError[] }>,
  size: number,
  onPage: (count: number) => void,
): Promise<T[]> => {
  const all: T[] = [];
  let after: string | null = null;
  let first = size;
  for (;;) {
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask(first, after);
    } catch (error) {
      if (first > 10 && timedOut(error)) {
        first = Math.ceil(first / 2);
        continue;
      }
      throw error;
    }
    if (first > 10 && answer.errors.some((error) => error.type === "RESOURCE_LIMITS_EXCEEDED")) {
      first = Math.ceil(first / 2);
      continue;
    }
    if (!answer.connection) {
      if (answer.errors.length > 0) throw new Error(answer.errors.map((error) => error.message).join("; "));
      return all;
    }
    all.push(...present(answer.connection.nodes));
    onPage(all.length);
    if (!answer.connection.pageInfo.hasNextPage || !answer.connection.pageInfo.endCursor) return all;
    after = answer.connection.pageInfo.endCursor;
  }
};

type DatedRelease = GqlRelease & { tagCommit: { committedDate: string } | null };

/** The repository and its releases, with the date of the commit each tag points at. */
const RELEASES_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    nameWithOwner description url stargazerCount
    releases(first: $first, after: $after, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes { tagName name isDraft isPrerelease publishedAt url description tagCommit { committedDate } }
    }
  }
}`;

/** The cursor of a compare's page at `offset`: base64 of the offset, unpadded (see `fetchBundleGraphql.ts`). */
const offsetCursor = (offset: number) => Buffer.from(String(offset)).toString("base64").replace(/=+$/, "");

const WINDOW_ALIASES = 50;

/** Pages of release windows, `WINDOW_ALIASES` to a request, halved when GitHub times out; `null` where it had none. */
const askWindows = async (owner: string, name: string, asks: readonly WindowPageAsk[]): Promise<(GqlWindowPage | null)[]> => {
  const pages: (GqlWindowPage | null)[] = [];
  let size = WINDOW_ALIASES;
  for (let start = 0; start < asks.length; ) {
    const chunk = asks.slice(start, start + size);
    const { query, variables } = windowsQuery(chunk);
    try {
      const answer = await gh<WindowsAnswer>(query, { owner, name, ...variables });
      chunk.forEach((_, index) => pages.push(answer.data?.repository[`w${index}`]?.compare?.commits ?? null));
      start += chunk.length;
    } catch (error) {
      if (size > 1 && timedOut(error)) {
        size = Math.ceil(size / 2);
        continue;
      }
      throw error;
    }
  }
  return pages;
};

/** Each window's commit shas, whole; `null` for one GitHub could not compare or did not page in full (placed by date). */
const windowShas = async (
  owner: string,
  name: string,
  pairs: readonly ({ base: string; head: string } | null)[],
  log: (words: string) => void,
): Promise<(Set<string> | null)[]> => {
  const index = pairs.flatMap((pair, window) => (pair ? [{ pair, window }] : []));
  const firstPages = await askWindows(owner, name, index.map(({ pair }) => pair));
  const shas: (Set<string> | null)[] = pairs.map(() => null);
  const totals: number[] = pairs.map(() => 0);
  const rest: { ask: WindowPageAsk; window: number }[] = [];
  index.forEach(({ pair, window }, at) => {
    const page = firstPages[at];
    if (!page) return;
    shas[window] = new Set(present(page.nodes).map((node) => node.oid));
    totals[window] = page.totalCount ?? 0;
    for (let offset = shas[window]!.size; offset < totals[window]!; offset += 100) {
      rest.push({ ask: { ...pair, after: offsetCursor(offset) }, window });
    }
  });
  log(`  ${totals.reduce((sum, total) => sum + total, 0)} commits across ${index.length} windows, ${rest.length} more pages`);
  const pages = await askWindows(owner, name, rest.map(({ ask }) => ask));
  pages.forEach((page, at) => {
    for (const node of present(page?.nodes)) shas[rest[at]!.window]?.add(node.oid);
  });
  return shas.map((set, window) => (set && set.size >= totals[window]! ? set : null));
};

const main = async () => {
  const args = process.argv.slice(2);
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? args[outAt + 1] : undefined;
  const fullName = args.find((arg, at) => !arg.startsWith("--") && at !== outAt + 1);
  const [owner, name] = fullName?.split("/") ?? [];
  if (!owner || !name) {
    console.error("Usage: tsx scripts/githubHistory.ts owner/repo [--out file.github.json]");
    process.exit(1);
  }
  const log = (words: string) => console.error(words);

  log(`Releases of ${owner}/${name}`);
  let repository: GqlRepository | undefined;
  const listed = await allPages<DatedRelease>(
    async (first, after) => {
      const answer = await gh<{ repository: GqlRepository & { releases: Connection<DatedRelease> } }>(RELEASES_QUERY, {
        owner,
        name,
        first,
        after,
      });
      const data = answer.data?.repository;
      if (!data) throw new Error(answer.errors.map((error) => error.message).join("; ") || `No repository ${owner}/${name}`);
      repository ??= data;
      return { connection: data.releases, errors: answer.errors };
    },
    100,
    (count) => log(`  ${count}`),
  );
  if (!repository) throw new Error(`No repository ${owner}/${name}`);

  // Newest first by the commit each tag points at: GitHub's own order is when the release was made.
  const taggedAt = (release: DatedRelease) => release.tagCommit?.committedDate ?? release.publishedAt ?? "";
  const newestFirst = listed.filter((release) => !release.isDraft).sort((a, b) => taggedAt(b).localeCompare(taggedAt(a)));

  log("Release windows");
  const pairs = newestFirst.map((release, at) => {
    const base = newestFirst[at + 1];
    return base ? { base: base.tagName, head: release.tagName } : null;
  });
  const shasNewestFirst = await windowShas(owner, name, pairs, log);

  const repositoryRow = repositoryRecord(graphqlRepository(repository), new Date().toISOString());
  const releases = releaseRecords(repositoryRow.id, newestFirst.map(graphqlRelease)).map((release, at) => ({
    ...release,
    taggedAt: taggedAt(newestFirst[newestFirst.length - 1 - at]!),
  }));
  // The oldest release has no window: what merged by its tag shipped in it. Dates are the tag's.
  const windows: ReleaseWindow[] = releases.map((release, at) => ({
    releaseId: release.id,
    releaseOrder: release.releaseOrder,
    commitShas: shasNewestFirst[releases.length - 1 - at] ?? null,
    ...(release.taggedAt ? { publishedAt: release.taggedAt } : {}),
  }));
  const placedByDate = windows.filter((window) => window.commitShas === null).length;
  log(`  ${windows.length - placedByDate} windows by commit, ${placedByDate} by date`);

  log("Merged pull requests");
  const pulls = await allPages<GqlPull>(
    async (first, after) => {
      const answer = await gh<PullsAnswer>(PULLS_QUERY, { owner, name, first, after });
      return { connection: answer.data?.repository.pullRequests, errors: answer.errors };
    },
    100,
    (count) => log(`  ${count}`),
  );

  log("Issues");
  const issues = await allPages<GqlIssue>(
    async (first, after) => {
      const answer = await gh<IssuesAnswer>(ISSUES_QUERY, { owner, name, first, after, since: null });
      return { connection: answer.data?.repository.issues, errors: answer.errors };
    },
    50,
    (count) => log(`  ${count}`),
  );

  const bundle: GitHubBundle = assembleBundle({
    repository: repositoryRow,
    releases,
    windows,
    pulls: pulls.filter((pull) => pull.mergedAt).map((pull) => fetchedGraphqlPull(pull, repositoryRow.name)),
    issues: issues.map((issue) => fetchedGraphqlIssue(issue, repositoryRow.name)),
  });

  const file = out ?? `${repositoryRow.name.replace("/", "-")}.github.json`;
  await writeFile(file, JSON.stringify(bundle));
  log(
    `Wrote ${file}: ${bundle.releases.length} releases, ${bundle.pulls.length} pull requests, ` +
      `${bundle.issues?.length ?? 0} issues, ${bundle.people.length} people, ${bundle.labels?.length ?? 0} labels`,
  );
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
