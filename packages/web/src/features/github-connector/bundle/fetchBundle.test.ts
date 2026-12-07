import type { GitHubBundle } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { createGithubClient } from "../api/githubClient";
import type { components } from "../api/githubRest.types";

import { fetchOlderReleases, fetchPullCommits, fetchRepositoryBundle, refreshBundle } from "./fetchBundle";
import type { ListedPull } from "./flatten";

type Schemas = components["schemas"];

const API = "https://api.github.com";
const REPO = "/repos/acme/rocket";

// Fixtures carry only the fields the fetch and the flattener read.
const user = (login: string) =>
  ({
    login,
    html_url: `https://github.com/${login}`,
    avatar_url: `https://avatars.githubusercontent.com/${login}`,
  }) as Schemas["simple-user"];

const release = (tag: string, publishedAt: string) =>
  ({
    tag_name: tag,
    name: tag,
    body: "",
    draft: false,
    prerelease: false,
    published_at: publishedAt,
    html_url: `https://github.com/acme/rocket/releases/tag/${tag}`,
  }) as Schemas["release"];

const pull = (number: number, mergedAt: string | null, updatedAt: string, login = "ada") =>
  ({
    number,
    title: `Pull ${number}`,
    html_url: `https://github.com/acme/rocket/pull/${number}`,
    merged_at: mergedAt,
    updated_at: updatedAt,
    merge_commit_sha: `m${number}`,
    labels: [],
    user: user(login),
  }) as unknown as ListedPull;

const commit = (sha: string, author: Schemas["commit"]["author"]) =>
  ({
    sha,
    html_url: `https://github.com/acme/rocket/commit/${sha}`,
    author,
    commit: {
      message: `Commit ${sha}\n\nBody.`,
      author: { name: "Somebody", date: "2026-02-01T10:00:00Z" },
      committer: null,
    },
  }) as unknown as Schemas["commit"];

const shas = (...list: string[]) => ({
  commits: list.map((sha) => commit(sha, null)),
});

const V0_9 = release("v0.9", "2026-01-01T10:00:00Z");
const V1_0 = release("v1.0", "2026-01-10T10:00:00Z");
const V1_1 = release("v1.1", "2026-02-10T10:00:00Z");
const V1_2 = release("v1.2", "2026-03-10T10:00:00Z");
const V1_3 = release("v1.3", "2026-03-15T10:00:00Z");

/**
 * A fake api.github.com: each path answers its pages in order, the `page` query picking one, with
 * a `Link` to the next while there is one. Paths it doesn't know answer 404, as GitHub does.
 */
const fakeGithub = (routes: Record<string, unknown[]>) => {
  const requested: string[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL((input as Request).url);
    requested.push(`${url.pathname}${url.search}`);
    const pagesOf = routes[url.pathname];
    if (!pagesOf) return Response.json({ message: "Not Found" }, { status: 404 });
    const page = Number(url.searchParams.get("page") ?? "1");
    const headers = new Headers({ "content-type": "application/json" });
    if (page < pagesOf.length) {
      const next = new URL(url);
      next.searchParams.set("page", String(page + 1));
      headers.set("link", `<${next.href}>; rel="next", <${API}${url.pathname}?page=${pagesOf.length}>; rel="last"`);
    }
    return new Response(JSON.stringify(pagesOf[page - 1]), {
      status: 200,
      headers,
    });
  };
  const gh = createGithubClient({
    getToken: async () => "t",
    fetch: fetch as typeof globalThis.fetch,
    cache: { get: async () => undefined, set: async () => {} },
    sleep: async () => {},
  });
  return { gh, routes, requested };
};

const repository = {
  full_name: "acme/rocket",
  description: "A rocket.",
  html_url: "https://github.com/acme/rocket",
  stargazers_count: 42,
};

/**
 * Three releases. Fetched two at a time, v1.0 bounds the window: compare places pull 3 in v1.2
 * though it merged before v1.1 was published, pull 5 merged after the newest, pull 4 never merged,
 * and pulls 0 and -1 merged before v1.0 (shipped in it or earlier): the page of -1, more than 30
 * days before v1.0, is the last read.
 */
const rocket = () =>
  fakeGithub({
    [REPO]: [repository],
    [`${REPO}/releases`]: [[V1_2, V1_1, V1_0]],
    [`${REPO}/compare/v1.0...v1.1`]: [shas("m1", "x1")],
    [`${REPO}/compare/v1.1...v1.2`]: [shas("m2"), shas("m3")],
    [`${REPO}/pulls`]: [
      [
        pull(5, "2026-03-20T10:00:00Z", "2026-03-20T10:00:00Z", "grace"),
        pull(4, null, "2026-03-01T10:00:00Z"),
        pull(2, "2026-02-20T10:00:00Z", "2026-02-25T10:00:00Z", "linus"),
        pull(3, "2026-02-08T10:00:00Z", "2026-02-09T10:00:00Z"),
        pull(1, "2026-02-05T10:00:00Z", "2026-02-06T10:00:00Z"),
      ],
      [pull(0, "2026-01-05T10:00:00Z", "2026-01-06T10:00:00Z")],
      [pull(-1, "2025-12-01T10:00:00Z", "2025-12-01T10:00:00Z")],
      [pull(-2, "2025-11-01T10:00:00Z", "2025-11-01T10:00:00Z")],
    ],
    [`${REPO}/pulls/2/commits`]: [
      [commit("c1", user("linus")), commit("c2", {} as Schemas["empty-object"])],
      [commit("c3", user("hedy"))],
    ],
  });

const placement = (bundle: GitHubBundle) =>
  Object.fromEntries(bundle.pulls.map((record) => [record.id, `${record.release} ${record.releaseOrder}`]));
const orders = (bundle: GitHubBundle) => bundle.releases.map((record) => `${record.id} ${record.releaseOrder}`);

describe("fetchRepositoryBundle", () => {
  it("not exact (no token): asks for no compare, places by merge date, reads few pages", async () => {
    const { gh, requested } = rocket();
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, exact: false });

    expect(requested.some((path) => path.includes("/compare/"))).toBe(false);
    expect(placement(bundle)).toEqual({
      "pull:5": "release:unreleased 3",
      "pull:2": "release:v1.2 2",
      // By date, pull 3 merged before v1.1 was published: v1.1 (compare would say v1.2).
      "pull:3": "release:v1.1 1",
      "pull:1": "release:v1.1 1",
    });
  });

  it("not exact and unbounded, reads at most three pages of pull requests", async () => {
    const pages = Array.from({ length: 6 }, (_, index) => [
      pull(100 - index, "2026-01-01T10:00:00Z", `2026-01-0${6 - index}T10:00:00Z`),
    ]);
    const { gh, requested } = fakeGithub({
      [REPO]: [repository],
      [`${REPO}/releases`]: [[]],
      [`${REPO}/pulls`]: pages,
    });
    await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", exact: false });
    expect(requested.filter((path) => path.startsWith(`${REPO}/pulls`))).toHaveLength(3);
  });

  it("places merged pull requests by compare, the oldest release bounded by the one before it", async () => {
    const { gh, requested } = rocket();
    const progress: string[] = [];
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
      releaseLimit: 2,
      onProgress: (words) => progress.push(words),
    });

    expect(bundle.repository).toEqual([
      expect.objectContaining({
        id: "repo:acme/rocket",
        name: "acme/rocket",
        stars: 42,
      }),
    ]);
    expect(orders(bundle)).toEqual(["release:v1.1 1", "release:v1.2 2", "release:unreleased 3"]);
    expect(bundle.releases.at(-1)).toMatchObject({
      previous: "release:v1.2",
      url: "https://github.com/acme/rocket",
    });
    expect(placement(bundle)).toEqual({
      "pull:5": "release:unreleased 3",
      "pull:2": "release:v1.2 2",
      // Merged before v1.1 was published, but not in its tag: compare says v1.2.
      "pull:3": "release:v1.2 2",
      "pull:1": "release:v1.1 1",
    });
    expect(bundle.people.map((person) => `${person.id} ${person.releaseOrder}`).sort()).toEqual([
      "person:ada 1",
      "person:grace 3",
      "person:linus 2",
    ]);
    // The third page ends more than 30 days before v1.0 was published: the fourth is never asked for.
    expect(requested.filter((path) => path.startsWith(`${REPO}/pulls`))).toHaveLength(3);
    // Both pages of the v1.1...v1.2 compare were read.
    expect(requested.filter((path) => path.includes("compare/v1.1...v1.2"))).toHaveLength(2);
    expect(progress).toEqual([
      "Fetching releases",
      "Placing pull requests in releases (1 of 2)",
      "Placing pull requests in releases (2 of 2)",
      "Fetching pull requests",
      "Fetching issues",
    ]);
  });

  it("places by date in the oldest release when no release came before it", async () => {
    const { gh } = fakeGithub({
      [REPO]: [repository],
      [`${REPO}/releases`]: [[V1_1, V1_0]],
      [`${REPO}/compare/v1.0...v1.1`]: [shas("m2")],
      [`${REPO}/pulls`]: [
        [
          pull(2, "2026-02-01T10:00:00Z", "2026-02-01T10:00:00Z"),
          pull(1, "2026-01-05T10:00:00Z", "2026-01-05T10:00:00Z"),
        ],
      ],
    });
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
    });
    expect(orders(bundle)).toEqual(["release:v1.0 1", "release:v1.1 2"]);
    expect(placement(bundle)).toEqual({
      "pull:2": "release:v1.1 2",
      "pull:1": "release:v1.0 1",
    });
  });

  it("stops at ten pages of pull requests when nothing bounds them", async () => {
    const page = (number: number) => [pull(number, null, "2026-01-01T10:00:00Z")];
    const { gh, requested } = fakeGithub({
      [REPO]: [repository],
      [`${REPO}/releases`]: [[]],
      [`${REPO}/pulls`]: Array.from({ length: 12 }, (_, index) => page(index)),
    });
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
    });
    expect(requested.filter((path) => path.startsWith(`${REPO}/pulls`))).toHaveLength(10);
    expect(bundle.releases).toEqual([]);
  });

  it("puts everything under Unreleased when the repository has no releases", async () => {
    const { gh } = fakeGithub({
      [REPO]: [repository],
      [`${REPO}/releases`]: [[]],
      [`${REPO}/pulls`]: [[pull(1, "2026-01-05T10:00:00Z", "2026-01-05T10:00:00Z")]],
    });
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
    });
    expect(orders(bundle)).toEqual(["release:unreleased 1"]);
    expect(bundle.releases[0]!.previous).toBeUndefined();
    expect(placement(bundle)).toEqual({ "pull:1": "release:unreleased 1" });
  });

  it("falls back to dates for a release whose compare 404s (its tag deleted), without failing", async () => {
    const { gh } = fakeGithub({
      [REPO]: [repository],
      [`${REPO}/releases`]: [[V1_1, V1_0, V0_9]],
      [`${REPO}/compare/v0.9...v1.0`]: [shas("m1")],
      // No v1.0...v1.1 compare: GitHub answers 404.
      [`${REPO}/pulls`]: [
        [
          pull(2, "2026-02-01T10:00:00Z", "2026-02-01T10:00:00Z"),
          pull(1, "2026-01-05T10:00:00Z", "2026-01-05T10:00:00Z"),
        ],
      ],
    });
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
      releaseLimit: 2,
    });
    expect(placement(bundle)).toEqual({
      "pull:2": "release:v1.1 2",
      "pull:1": "release:v1.0 1",
    });
  });
});

describe("fetchRepositoryBundle, issues", () => {
  const issue = (number: number, createdAt: string, fields: Record<string, unknown> = {}) =>
    ({
      number,
      title: `Issue ${number}`,
      html_url: `https://github.com/acme/rocket/issues/${number}`,
      state: "open",
      created_at: createdAt,
      closed_at: null,
      comments: 0,
      labels: [],
      assignees: [],
      user: user("grace"),
      ...fields,
    }) as unknown as Schemas["issue"];
  const comment = (number: number, login: string) =>
    ({ issue_url: `${API}${REPO}/issues/${number}`, user: user(login) }) as unknown as Schemas["issue-comment"];
  const bug = { name: "bug", color: "d73a4a", description: "Something is wrong" };

  /** The rocket, its pull 2 closing issue 6, with issues and comments. */
  const withIssues = () => {
    const github = rocket();
    const [pulls] = github.routes[`${REPO}/pulls`] as ListedPull[][];
    const two = pulls!.findIndex((listed) => listed.number === 2);
    pulls![two] = { ...pulls![two]!, body: "Fixes #6.", labels: [bug], assignees: [user("hedy")] } as ListedPull;
    github.routes[`${REPO}/issues`] = [
      [
        issue(7, "2026-03-18T10:00:00Z"),
        // GitHub lists pull requests among the issues: not an issue.
        issue(2, "2026-02-20T10:00:00Z", { pull_request: { url: "" } }),
        issue(6, "2026-02-01T10:00:00Z", { state: "closed", closed_at: "2026-02-20T10:00:00Z", labels: [bug] }),
        issue(8, "2026-01-20T10:00:00Z", { labels: ["question"], assignees: [user("linus")], user: user("mia") }),
      ],
    ];
    github.routes[`${REPO}/issues/comments`] = [[comment(8, "hedy"), comment(2, "grace"), comment(99, "nobody")]];
    return github;
  };

  it("brings in the window's issues, each with the pull request that closes it or by when it was opened", async () => {
    const { gh, requested } = withIssues();
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2 });

    expect(Object.fromEntries((bundle.issues ?? []).map((record) => [record.id, `${record.release} ${record.releaseOrder}`]))).toEqual({
      // Opened after the newest release.
      "issue:7": "release:unreleased 3",
      // Closed by pull 2, which shipped in v1.2.
      "issue:6": "release:v1.2 2",
      // Opened before v1.1 was published.
      "issue:8": "release:v1.1 1",
    });
    const pull2 = bundle.pulls.find((record) => record.id === "pull:2")!;
    expect(pull2).toMatchObject({ closes: ["issue:6"], labelIds: ["label:bug"], assignees: ["person:hedy"], commenters: ["person:grace"] });
    expect(bundle.issues!.find((record) => record.id === "issue:8")).toMatchObject({
      author: "person:mia",
      assignees: ["person:linus"],
      commenters: ["person:hedy"],
      labelIds: ["label:question"],
    });
    expect(bundle.labels).toEqual([
      { id: "label:bug", name: "bug", color: "d73a4a", description: "Something is wrong", releaseOrder: 2, url: "https://github.com/acme/rocket/labels/bug" },
      { id: "label:question", name: "question", color: "", description: "", releaseOrder: 1, url: "https://github.com/acme/rocket/labels/question" },
    ]);
    expect(bundle.people.map((person) => `${person.id} ${person.releaseOrder}`).sort()).toEqual([
      "person:ada 1",
      "person:grace 2",
      "person:hedy 1",
      "person:linus 1",
      "person:mia 1",
    ]);
    // Issues and comments updated since 30 days before v1.0 was published, the release that bounds the window.
    const since = encodeURIComponent("2025-12-11T10:00:00.000Z");
    expect(requested.filter((path) => path.startsWith(`${REPO}/issues?`))).toEqual([expect.stringContaining(`since=${since}`)]);
    expect(requested.filter((path) => path.startsWith(`${REPO}/issues/comments`))).toEqual([expect.stringContaining(`since=${since}`)]);
  });

  it("brings in the milestones REST's listings already carry, at no request, without a token too", async () => {
    const { gh, routes, requested } = withIssues();
    const launch = { number: 1, title: "Launch", html_url: "https://github.com/acme/rocket/milestone/1", state: "open", due_on: null, description: "Lift off." };
    const [issues] = routes[`${REPO}/issues`] as Schemas["issue"][][];
    issues![2] = { ...issues![2]!, milestone: launch } as unknown as Schemas["issue"];
    const before = requested.length;
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, exact: false });
    expect(bundle.milestones).toEqual([
      { id: "milestone:1", name: "Launch", number: 1, state: "open", description: "Lift off.", url: "https://github.com/acme/rocket/milestone/1", releaseOrder: 2 },
    ]);
    expect(bundle.issues!.find((record) => record.id === "issue:6")!.milestone).toBe("milestone:1");
    expect(requested.slice(before).some((path) => path.includes("milestone"))).toBe(false);
  });

  it("not exact (no token), reads at most two pages of issues and one of comments", async () => {
    const { gh, requested, routes } = withIssues();
    routes[`${REPO}/issues`] = Array.from({ length: 5 }, (_, index) => [issue(50 + index, "2026-01-20T10:00:00Z")]);
    routes[`${REPO}/issues/comments`] = Array.from({ length: 5 }, () => [comment(50, "hedy")]);
    await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket", releaseLimit: 2, exact: false });
    expect(requested.filter((path) => path.startsWith(`${REPO}/issues?`))).toHaveLength(2);
    expect(requested.filter((path) => path.startsWith(`${REPO}/issues/comments`))).toHaveLength(1);
  });

  it("reads a repository whose issues GitHub won't list (turned off) with none, and one with no releases or pull requests", async () => {
    const { gh } = fakeGithub({ [REPO]: [repository], [`${REPO}/releases`]: [[]], [`${REPO}/pulls`]: [[]] });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket" });
    expect(bundle).toMatchObject({ releases: [], pulls: [], issues: [], labels: [], people: [] });
  });

  it("puts an issue opened in a repository with no releases under Unreleased", async () => {
    const { gh } = fakeGithub({
      [REPO]: [repository],
      [`${REPO}/releases`]: [[]],
      [`${REPO}/pulls`]: [[]],
      [`${REPO}/issues`]: [[issue(1, "2026-01-05T10:00:00Z")]],
    });
    const bundle = await fetchRepositoryBundle(gh, { owner: "acme", repo: "rocket" });
    expect(orders(bundle)).toEqual(["release:unreleased 1"]);
    expect(bundle.issues!.map((record) => `${record.id} ${record.release}`)).toEqual(["issue:1 release:unreleased"]);
  });
});

describe("fetchPullCommits", () => {
  it("adds a pull request's commits and their authors, and asking twice changes nothing", async () => {
    const { gh } = rocket();
    const bundle = await fetchRepositoryBundle(gh, {
      owner: "acme",
      repo: "rocket",
      releaseLimit: 2,
    });

    const once = await fetchPullCommits(gh, bundle, "pull:2");
    expect(once.commits).toEqual([
      expect.objectContaining({
        id: "commit:c1",
        pull: "pull:2",
        author: "person:linus",
        name: "Commit c1",
        releaseOrder: 2,
      }),
      expect.not.objectContaining({ author: expect.anything() }),
      expect.objectContaining({ id: "commit:c3", author: "person:hedy" }),
    ]);
    expect(once.commits[1]!.id).toBe("commit:c2");
    expect(once.pulls.find((record) => record.id === "pull:2")!.commitsLoaded).toBe(true);
    expect(once.pulls.filter((record) => record.commitsLoaded)).toHaveLength(1);
    expect(once.people.find((person) => person.id === "person:hedy")).toMatchObject({ releaseOrder: 2 });

    const twice = await fetchPullCommits(gh, once, "pull:2");
    expect(twice).toEqual(once);
  });
});

describe("refreshBundle", () => {
  it("reads as many of the newest releases again and keeps the commits loaded", async () => {
    const { gh, routes } = rocket();
    const bundle = await fetchPullCommits(
      gh,
      await fetchRepositoryBundle(gh, {
        owner: "acme",
        repo: "rocket",
        releaseLimit: 2,
      }),
      "pull:2",
    );

    // v1.3 is published since: the window moves up one, v1.1 now bounding it.
    routes[`${REPO}/releases`] = [[V1_3, V1_2, V1_1, V1_0]];
    routes[`${REPO}/compare/v1.2...v1.3`] = [shas("m9")];
    const refreshed = await refreshBundle(gh, bundle);

    expect(orders(refreshed)).toEqual(["release:v1.2 1", "release:v1.3 2", "release:unreleased 3"]);
    expect(placement(refreshed)).toEqual({
      "pull:5": "release:unreleased 3",
      "pull:2": "release:v1.2 1",
      "pull:3": "release:v1.2 1",
    });
    expect(refreshed.pulls.find((record) => record.id === "pull:2")!.commitsLoaded).toBe(true);
    expect(refreshed.commits.map((record) => `${record.id} ${record.releaseOrder}`)).toEqual([
      "commit:c1 1",
      "commit:c2 1",
      "commit:c3 1",
    ]);
    expect(refreshed.people.find((person) => person.id === "person:hedy")).toMatchObject({ releaseOrder: 1 });
  });
});

describe("fetchOlderReleases", () => {
  it("adds releases before the oldest, numbers them from the new oldest and keeps the commits loaded", async () => {
    const { gh } = rocket();
    const bundle = await fetchPullCommits(
      gh,
      await fetchRepositoryBundle(gh, {
        owner: "acme",
        repo: "rocket",
        releaseLimit: 2,
      }),
      "pull:2",
    );

    const older = await fetchOlderReleases(gh, bundle, { releaseLimit: 1 });

    expect(orders(older)).toEqual(["release:v1.0 1", "release:v1.1 2", "release:v1.2 3", "release:unreleased 4"]);
    expect(older.releases[0]!.previous).toBeUndefined();
    expect(placement(older)).toEqual({
      "pull:5": "release:unreleased 4",
      "pull:2": "release:v1.2 3",
      "pull:3": "release:v1.2 3",
      "pull:1": "release:v1.1 2",
      // Nothing came before v1.0, so it takes everything merged by its publication.
      "pull:0": "release:v1.0 1",
      "pull:-1": "release:v1.0 1",
      "pull:-2": "release:v1.0 1",
    });
    expect(older.commits.map((record) => `${record.id} ${record.releaseOrder}`)).toEqual([
      "commit:c1 3",
      "commit:c2 3",
      "commit:c3 3",
    ]);
  });
});
