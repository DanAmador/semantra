import type { GitHubBundle } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { createGithubClient } from "../api/githubClient";

import { fetchOlderReleases, fetchRepositoryBundle } from "./fetchBundle";
import { listingStart, offsetCursor, releasesWithinBudget } from "./fetchBundleGraphql";
import type { GqlIssue, GqlPull, GqlRelease } from "./graphqlQueries";

const actor = (login: string) => ({
  __typename: "User",
  login,
  url: `https://github.com/${login}`,
  avatarUrl: `https://avatars.githubusercontent.com/${login}`,
});

const release = (tag: string, publishedAt: string): GqlRelease => ({
  tagName: tag,
  name: tag,
  isDraft: false,
  isPrerelease: false,
  publishedAt,
  url: `https://github.com/acme/rocket/releases/tag/${tag}`,
  description: "",
});

const pull = (number: number, mergedAt: string, updatedAt: string, oid: string, fields: Partial<GqlPull> = {}): GqlPull => ({
  number,
  title: `Pull ${number}`,
  url: `https://github.com/acme/rocket/pull/${number}`,
  mergedAt,
  updatedAt,
  mergeCommit: { oid },
  author: actor("ada"),
  labels: { nodes: [] },
  assignees: { nodes: [] },
  comments: { nodes: [] },
  closingIssuesReferences: { nodes: [] },
  milestone: null,
  ...fields,
});

const issue = (number: number, createdAt: string, fields: Partial<GqlIssue> = {}): GqlIssue => ({
  number,
  title: `Issue ${number}`,
  url: `https://github.com/acme/rocket/issues/${number}`,
  state: "OPEN",
  createdAt,
  closedAt: null,
  author: actor("grace"),
  labels: { nodes: [] },
  assignees: { nodes: [] },
  comments: { totalCount: 0, nodes: [] },
  milestone: null,
  closedByPullRequestsReferences: { nodes: [] },
  timelineItems: { nodes: [] },
  ...fields,
});

const here = (number: number) => ({ number, repository: { nameWithOwner: "acme/rocket" } });
const filler = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

/**
 * A window's commit: its sha alone (committed by someone, long ago), or one GitHub committed, with
 * its headline: a merge on GitHub (`... (#12)`) or not (an agent's commit on a branch).
 */
type FakeCommit = string | { oid: string; githubAt: string; headline: string };

interface Fake {
  releases: GqlRelease[];
  /** Each window's commits by `base...head`. */
  compares: Record<string, FakeCommit[]>;
  pulls: GqlPull[];
  issues: GqlIssue[];
  /** Answer pages asked by offset from the start, as if GitHub's cursors were not offsets. */
  offsetsIgnored?: boolean;
  issuesRefused?: boolean;
  /** Issues pages larger than this trip GitHub's resource limits. */
  issueLimit?: number;
  /** Issues pages larger than this run past GitHub's ten seconds: 502. */
  issueTimeoutAbove?: number;
}

interface Asked {
  kind: "releases" | "windows" | "counts" | "search" | "pulls" | "issues";
  variables: Record<string, unknown>;
}

/** A fake api.github.com/graphql answering the four queries the fetch sends from `fake`. */
const fakeGraphql = (fake: Fake) => {
  const asked: Asked[] = [];
  const page = <T>(items: T[], variables: Record<string, unknown>) => {
    const start = variables.after ? Number(variables.after) : 0;
    const nodes = items.slice(start, start + Number(variables.first));
    const end = start + nodes.length;
    return { pageInfo: { hasNextPage: end < items.length, endCursor: String(end) }, nodes };
  };
  /** The pull requests a search finds: merged in its range of dates, oldest first. */
  const found = (search: string) => {
    const [, from, to] = /merged:(\S+)\.\.(\S+)/.exec(search)!;
    const end = to === "*" ? Number.POSITIVE_INFINITY : Date.parse(to!);
    return fake.pulls
      .filter((listed) => Date.parse(listed.mergedAt!) >= Date.parse(from!) && Date.parse(listed.mergedAt!) <= end)
      .sort((a, b) => Date.parse(a.mergedAt!) - Date.parse(b.mergedAt!));
  };
  const answer = (query: string, variables: Record<string, unknown>) => {
    if (query.includes("issueCount")) {
      asked.push({ kind: "counts", variables });
      return { data: Object.fromEntries(Object.entries(variables).map(([name, search]) => [`c${name.slice(1)}`, { issueCount: found(String(search)).length }])) };
    }
    if (query.includes("search(")) {
      asked.push({ kind: "search", variables });
      return { data: { search: page(found(String(variables.q)).slice(0, 1000), variables) } };
    }
    if (query.includes("releases(")) {
      asked.push({ kind: "releases", variables });
      return { data: { repository: { nameWithOwner: "acme/rocket", description: "A rocket.", url: "https://github.com/acme/rocket", stargazerCount: 42, releases: page(fake.releases, variables) } } };
    }
    if (query.includes("compare(")) {
      asked.push({ kind: "windows", variables });
      const repository: Record<string, unknown> = {};
      for (let index = 0; `b${index}` in variables; index += 1) {
        const tag = (name: string) => String(variables[name]).replace("refs/tags/", "");
        const oids = fake.compares[`${tag(`b${index}`)}...${tag(`h${index}`)}`];
        const after = variables[`a${index}`] as string | undefined;
        if (!oids) {
          repository[`w${index}`] = null;
          continue;
        }
        const start = after === undefined || fake.offsetsIgnored ? 0 : Number(atob(after));
        const real = after === undefined ? 0 : fake.offsetsIgnored ? Number(atob(after)) : start;
        // Ignoring the offset, GitHub would still say where the page it sent ends.
        const nodes = oids.slice(start, start + 100).map((commit) =>
          typeof commit === "string"
            ? { oid: commit, committedDate: "2020-01-01T00:00:00Z", committer: { name: "Somebody" }, messageHeadline: "Tidy (#1)" }
            : { oid: commit.oid, committedDate: commit.githubAt, committer: { name: "GitHub" }, messageHeadline: commit.headline },
        );
        const end = (fake.offsetsIgnored ? 0 : real) + nodes.length;
        repository[`w${index}`] = {
          compare: {
            commits: {
              ...(after === undefined ? { totalCount: oids.length } : {}),
              pageInfo: { hasNextPage: end < oids.length, endCursor: offsetCursor(end) },
              nodes,
            },
          },
        };
      }
      return { data: { repository } };
    }
    if (query.includes("pullRequests(")) {
      asked.push({ kind: "pulls", variables });
      return { data: { repository: { pullRequests: page(fake.pulls, variables) } } };
    }
    asked.push({ kind: "issues", variables });
    if (fake.issuesRefused) {
      return {
        data: { repository: { issues: null } },
        errors: [{ type: "FORBIDDEN", path: ["repository", "issues"], message: "Resource not accessible by integration" }],
      };
    }
    if (fake.issueLimit !== undefined && Number(variables.first) > fake.issueLimit) {
      return {
        data: { repository: { issues: null } },
        errors: [{ type: "RESOURCE_LIMITS_EXCEEDED", path: ["repository", "issues"], message: "Resource limits for this query exceeded." }],
      };
    }
    return { data: { repository: { issues: page(fake.issues, variables) } } };
  };
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const { query, variables } = (await (input as Request).json()) as { query: string; variables: Record<string, unknown> };
    if (query.includes("issues(") && fake.issueTimeoutAbove !== undefined && Number(variables.first) > fake.issueTimeoutAbove) {
      asked.push({ kind: "issues", variables });
      return new Response("<html>502 Bad Gateway</html>", { status: 502 });
    }
    return Response.json(answer(query, variables));
  };
  const gh = createGithubClient({
    getToken: async () => "t",
    fetch: fetch as typeof globalThis.fetch,
    cache: { get: async () => undefined, set: async () => {} },
    sleep: async () => {},
  });
  return { gh, asked, kinds: () => asked.map((ask) => ask.kind) };
};

const V1_0 = release("v1.0", "2026-01-10T10:00:00Z");
const V1_1 = release("v1.1", "2026-02-10T10:00:00Z");
const V1_2 = release("v1.2", "2026-03-10T10:00:00Z");

const placement = (bundle: GitHubBundle) =>
  Object.fromEntries(bundle.pulls.map((record) => [record.id, `${record.release} ${record.releaseOrder}`]));
const orders = (bundle: GitHubBundle) => bundle.releases.map((record) => `${record.id} ${record.releaseOrder}`);

/**
 * Three releases, two read: v1.0 bounds the window. v1.0...v1.1 holds 151 commits, pull 1's merge
 * commit on its second page; pull 3 merged before v1.1 was published but is in v1.2's window; pull
 * 0 merged before v1.0 (shipped in it or earlier); pull -1's page ends the listing.
 */
const rocket = (fields: Partial<Fake> = {}) =>
  fakeGraphql({
    releases: [V1_2, V1_1, V1_0],
    compares: {
      "v1.0...v1.1": [...filler("x", 120), "m1", ...filler("y", 30)],
      "v1.1...v1.2": ["m2", "m3"],
    },
    pulls: [
      pull(5, "2026-03-20T10:00:00Z", "2026-03-20T10:00:00Z", "m5"),
      pull(2, "2026-02-20T10:00:00Z", "2026-02-25T10:00:00Z", "m2", {
        author: actor("linus"),
        milestone: { number: 1, title: "Launch", url: "https://github.com/acme/rocket/milestone/1", state: "OPEN", dueOn: null, description: null },
      }),
      pull(3, "2026-02-08T10:00:00Z", "2026-02-09T10:00:00Z", "m3"),
      pull(1, "2026-02-05T10:00:00Z", "2026-02-06T10:00:00Z", "m1"),
      pull(0, "2026-01-05T10:00:00Z", "2026-01-06T10:00:00Z", "m0"),
      pull(-1, "2025-12-01T10:00:00Z", "2025-12-01T10:00:00Z", "m-1"),
    ],
    issues: [
      issue(7, "2026-03-18T10:00:00Z", {
        timelineItems: {
          nodes: [
            { isCrossRepository: false, source: { __typename: "Issue", number: 6 } },
            { isCrossRepository: false, source: { __typename: "Issue", number: 99 } },
            { isCrossRepository: false, source: { __typename: "PullRequest", number: 2 } },
          ],
        },
      }),
      issue(6, "2026-02-01T10:00:00Z", { state: "CLOSED", closedAt: "2026-02-09T10:00:00Z", closedByPullRequestsReferences: { nodes: [here(3)] } }),
    ],
    ...fields,
  });

describe("fetchRepositoryBundle over GraphQL", () => {
  it("connects in six requests: the releases, every window at once and the rest of them by offset, how many merged since, them, issues", async () => {
    const { gh, asked, kinds } = rocket();
    const progress: string[] = [];
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
      releaseLimit: 2,
      graphql: true,
      onProgress: (words) => progress.push(words),
    });

    expect(kinds()).toEqual(["releases", "windows", "windows", "counts", "search", "issues"]);
    // Merged since 30 days before v1.0 was published, the release that bounds the windows.
    expect(asked.find((ask) => ask.kind === "search")!.variables.q).toBe(
      "repo:acme/rocket is:pr is:merged merged:2025-12-11T10:00:00Z..* sort:created-asc",
    );
    expect(bundle.repository).toEqual([expect.objectContaining({ id: "repo:acme/rocket", stars: 42 })]);
    expect(orders(bundle)).toEqual(["release:v1.1 1", "release:v1.2 2", "release:unreleased 3"]);
    expect(placement(bundle)).toEqual({
      "pull:5": "release:unreleased 3",
      "pull:2": "release:v1.2 2",
      // Merged before v1.1 was published, but in v1.2's window.
      "pull:3": "release:v1.2 2",
      // Its merge commit is on the window's second page.
      "pull:1": "release:v1.1 1",
    });
    // Issues updated since 30 days before v1.0 was published.
    expect(asked.find((ask) => ask.kind === "issues")!.variables.since).toBe("2025-12-11T10:00:00.000Z");
    expect(progress).toEqual([
      "Fetching releases",
      "Placing pull requests in releases",
      "Fetching pull requests",
      "Fetching pull requests (5 of 5)",
      "Fetching issues",
      "Fetching issues (2 so far)",
    ]);
  });

  it("links what GitHub records: the issue a pull request closes from the issue's side, mentions, milestones", async () => {
    const { gh } = rocket();
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    const pulls = Object.fromEntries(bundle.pulls.map((record) => [record.id, record]));
    const issues = Object.fromEntries(bundle.issues!.map((record) => [record.id, record]));

    expect(pulls["pull:3"]!.closes).toEqual(["issue:6"]);
    // Closed by pull 3, which shipped in v1.2.
    expect(issues["issue:6"]).toMatchObject({ release: "release:v1.2", releaseOrder: 2, state: "closed" });
    expect(issues["issue:7"]).toMatchObject({ mentionedInIssues: ["issue:6"], mentionedInPulls: ["pull:2"] });
    expect(pulls["pull:2"]!.milestone).toBe("milestone:1");
    expect(bundle.milestones).toEqual([
      { id: "milestone:1", name: "Launch", number: 1, state: "open", description: "", url: "https://github.com/acme/rocket/milestone/1", releaseOrder: 2 },
    ]);
  });

  it("cuts the dates searched in halves until each finds no more than search answers (1,000)", async () => {
    const many = Array.from({ length: 1500 }, (_, index) =>
      pull(1000 + index, new Date(Date.parse("2026-01-12T00:00:00Z") + index * 60 * 60 * 1000).toISOString(), "2026-03-01T00:00:00Z", `s${index}`),
    );
    const { gh, kinds } = fakeGraphql({
      releases: [V1_2, V1_1, V1_0],
      compares: { "v1.0...v1.1": ["m1"], "v1.1...v1.2": many.map((listed) => listed.mergeCommit!.oid) },
      pulls: many,
      issues: [],
    });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(bundle.pulls).toHaveLength(1500);
    expect(bundle.pulls.every((record) => record.release === "release:v1.2")).toBe(true);
    expect(kinds().filter((kind) => kind === "counts").length).toBeGreaterThan(1);
  });

  it("lists merged pull requests by last update when no release bounds them, at most ten pages", async () => {
    const { gh, kinds } = fakeGraphql({
      releases: [],
      compares: {},
      pulls: [pull(1, "2026-01-05T10:00:00Z", "2026-01-05T10:00:00Z", "m1")],
      issues: [],
    });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", graphql: true });
    expect(kinds()).toEqual(["releases", "pulls", "issues"]);
    expect(placement(bundle)).toEqual({ "pull:1": "release:unreleased 1" });
  });

  it("pages a window the documented way when GitHub's cursors turn out not to be offsets", async () => {
    const { gh, kinds } = rocket({ offsetsIgnored: true });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(placement(bundle)["pull:1"]).toBe("release:v1.1 1");
    expect(kinds().filter((kind) => kind === "windows").length).toBeGreaterThan(2);
  });

  it("places a window longer than 5,000 commits by date, never fetching its commits, and reads no release past it", async () => {
    const { gh, kinds } = rocket({ compares: { "v1.0...v1.1": ["m1"], "v1.1...v1.2": filler("x", 5001) } });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(kinds().filter((kind) => kind === "windows")).toHaveLength(1);
    // The newest is over the budget alone: it is read, by date, and v1.1 bounds it.
    expect(orders(bundle)).toEqual(["release:v1.2 1", "release:unreleased 2"]);
    expect(placement(bundle)).toEqual({ "pull:5": "release:unreleased 2", "pull:2": "release:v1.2 1" });
  });

  it("reads issues GitHub refuses the token as none, and asks again at half the size for a page too costly", async () => {
    const refused = rocket({ issuesRefused: true });
    const bundle = await fetchRepositoryBundle(refused.gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(bundle.issues).toEqual([]);
    expect(bundle.pulls).toHaveLength(4);

    const costly = rocket({ issueLimit: 25 });
    const read = await fetchRepositoryBundle(costly.gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(costly.asked.filter((ask) => ask.kind === "issues").map((ask) => ask.variables.first)).toEqual([50, 25]);
    expect(read.issues).toHaveLength(2);

    const slow = rocket({ issueTimeoutAbove: 13 });
    const timedOut = await fetchRepositoryBundle(slow.gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(slow.asked.filter((ask) => ask.kind === "issues").map((ask) => ask.variables.first)).toEqual([50, 25, 13]);
    expect(timedOut.issues).toHaveLength(2);
  });

  it("reads pull requests and issues back to a day before the earliest merge on GitHub in the windows read, not a month", async () => {
    const { gh, asked } = rocket({
      compares: {
        "v1.0...v1.1": [
          { oid: "m1", githubAt: "2026-01-04T10:00:00Z", headline: "Add engine (#1)" },
          // GitHub committed it, but on a branch (an agent's commit): no merge.
          { oid: "p1", githubAt: "2025-12-20T10:00:00Z", headline: "Initial plan" },
          "x1",
        ],
        "v1.1...v1.2": [{ oid: "m2", githubAt: "2026-02-20T10:00:00Z", headline: "Merge pull request #2 from linus/fuel" }],
      },
    });
    await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, graphql: true });
    expect(asked.find((ask) => ask.kind === "issues")!.variables.since).toBe("2026-01-03T10:00:00.000Z");
  });
});

describe("the commit budget (owner, budget A)", () => {
  it("keeps the newest releases while their windows hold at most 3,000 commits, at least one beyond those held", () => {
    expect(releasesWithinBudget([2500, 1000, 10], 0)).toBe(1);
    expect(releasesWithinBudget([1000, 1500, 500, 1], 0)).toBe(3);
    expect(releasesWithinBudget([4000], 0)).toBe(1);
    expect(releasesWithinBudget([], 0)).toBe(0);
    // Held ones don't count: Load older brings at least one more, then what fits.
    expect(releasesWithinBudget([2500, 2000, 1000, 1000], 1)).toBe(3);
    expect(releasesWithinBudget([2500, 4000, 1000], 1)).toBe(2);
  });

  it("starts the listing a day before the earliest merge on GitHub in the windows, never earlier than 30 days before the release that bounds them, nor later than it", () => {
    const since = "2026-03-01T00:00:00Z";
    expect(new Date(listingStart(since, Date.parse("2026-02-20T12:00:00Z"))!).toISOString()).toBe("2026-02-19T12:00:00.000Z");
    expect(new Date(listingStart(since, Date.parse("2025-06-01T00:00:00Z"))!).toISOString()).toBe("2026-01-30T00:00:00.000Z");
    expect(new Date(listingStart(since, Date.parse("2026-03-05T00:00:00Z"))!).toISOString()).toBe("2026-03-01T00:00:00.000Z");
    // Nothing merged on GitHub in the windows: the month's slack, as before.
    expect(new Date(listingStart(since, undefined)!).toISOString()).toBe("2026-01-30T00:00:00.000Z");
    expect(listingStart(undefined, undefined)).toBeUndefined();
  });

  it("encodes a compare page's offset as GitHub's cursor", () => {
    expect(offsetCursor(100)).toBe("MTAw");
    expect(offsetCursor(5)).toBe("NQ");
  });

  it("connects with fewer releases when the newest are big, and Load older brings the next ones under the same budget", async () => {
    const { gh, asked } = fakeGraphql({
      releases: [V1_2, V1_1, V1_0],
      compares: { "v1.1...v1.2": [...filler("a", 2500), "m2"], "v1.0...v1.1": [...filler("b", 999), "m1"] },
      pulls: [
        pull(2, "2026-02-20T10:00:00Z", "2026-02-25T10:00:00Z", "m2"),
        pull(1, "2026-02-05T10:00:00Z", "2026-02-06T10:00:00Z", "m1"),
      ],
      issues: [],
    });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", graphql: true });
    expect(orders(bundle)).toEqual(["release:v1.2 1"]);
    expect(placement(bundle)).toEqual({ "pull:2": "release:v1.2 1" });
    // Only the kept window's other pages were asked for: 25 of them.
    const rest = asked.filter((ask) => ask.kind === "windows")[1]!;
    expect(Object.keys(rest.variables).filter((name) => name.startsWith("a"))).toHaveLength(25);

    const older = await fetchOlderReleases(gh, bundle, { graphql: true });
    expect(orders(older)).toEqual(["release:v1.0 1", "release:v1.1 2", "release:v1.2 3"]);
    expect(placement(older)).toEqual({ "pull:2": "release:v1.2 3", "pull:1": "release:v1.1 2" });
  });
});
