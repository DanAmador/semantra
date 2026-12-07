import type { GitHubBundleRelease } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { assembleBundle } from "./assembleBundle";
import type { FetchedIssue, FetchedPull, PersonRow } from "./flatten";

const person = (login: string): PersonRow => ({
  id: `person:${login}`,
  name: login,
  url: `https://github.com/${login}`,
  avatarUrl: `https://avatars.githubusercontent.com/${login}`,
});

const release = (tag: string, order: number, publishedAt: string, previous?: string): GitHubBundleRelease => ({
  id: `release:${tag}`,
  repository: "repo:acme/rocket",
  ...(previous ? { previous } : {}),
  name: tag,
  tag,
  releaseOrder: order,
  publishedAt,
  prerelease: false,
  body: "",
  url: `https://github.com/acme/rocket/releases/tag/${tag}`,
});

const pull = (number: number, mergeCommit: string, fields: Partial<FetchedPull> = {}): FetchedPull => ({
  number,
  title: `Pull ${number}`,
  url: `https://github.com/acme/rocket/pull/${number}`,
  mergedAt: "2026-02-01T10:00:00Z",
  mergeCommit,
  author: person("ada"),
  assignees: [],
  labels: [],
  commenters: [],
  closes: [],
  ...fields,
});

const issue = (number: number, fields: Partial<FetchedIssue> = {}): FetchedIssue => ({
  number,
  title: `Issue ${number}`,
  url: `https://github.com/acme/rocket/issues/${number}`,
  state: "open",
  createdAt: "2026-01-20T10:00:00Z",
  comments: 0,
  author: person("grace"),
  assignees: [],
  labels: [],
  commenters: [],
  closedBy: [],
  ...fields,
});

const launch = {
  id: "milestone:1",
  name: "Launch",
  number: 1,
  state: "open",
  description: "",
  url: "https://github.com/acme/rocket/milestone/1",
};

const V1 = release("v1.0", 1, "2026-01-10T10:00:00Z");
const V2 = release("v1.1", 2, "2026-02-10T10:00:00Z", "release:v1.0");

const assemble = (pulls: FetchedPull[], issues: FetchedIssue[]) =>
  assembleBundle({
    repository: {
      id: "repo:acme/rocket",
      name: "acme/rocket",
      description: "",
      url: "https://github.com/acme/rocket",
      stars: 0,
      fetchedAt: "2026-03-01T10:00:00Z",
    },
    releases: [V1, V2],
    windows: [
      { releaseId: V1.id, releaseOrder: 1, commitShas: null, publishedAt: V1.publishedAt! },
      { releaseId: V2.id, releaseOrder: 2, commitShas: new Set(["m2", "m3"]), publishedAt: V2.publishedAt! },
    ],
    pulls,
    issues,
  });

describe("assembleBundle", () => {
  it("joins the closing GitHub records on both sides, and keeps only the issues fetched", () => {
    const bundle = assemble(
      [pull(2, "m2", { closes: [5, 99] }), pull(3, "m3")],
      // Issue 6 says pull 3 closes it, though pull 3 names no issue itself.
      [issue(5), issue(6, { closedBy: [3, 77] })],
    );
    const closes = Object.fromEntries(bundle.pulls.map((record) => [record.id, record.closes]));
    expect(closes).toEqual({ "pull:2": ["issue:5"], "pull:3": ["issue:6"] });
    // An issue comes with the release of the pull request that closes it.
    expect(bundle.issues!.find((record) => record.id === "issue:6")).toMatchObject({ release: "release:v1.1", releaseOrder: 2 });
  });

  it("links what GitHub recorded mentioning an issue, when it is in the bundle", () => {
    const bundle = assemble([pull(2, "m2")], [issue(5, { mentionedIn: { issues: [6, 40], pulls: [2, 41] } }), issue(6)]);
    expect(bundle.issues!.find((record) => record.id === "issue:5")).toMatchObject({
      mentionedInIssues: ["issue:6"],
      mentionedInPulls: ["pull:2"],
    });
    // REST can't say what mentions an issue: no mention fields at all.
    expect(bundle.issues!.find((record) => record.id === "issue:6")).not.toHaveProperty("mentionedInIssues");
  });

  it("collects the milestones pull requests and issues are in, each at the first release anything in it came with", () => {
    const bundle = assemble([pull(2, "m2", { milestone: launch })], [issue(5, { milestone: launch, createdAt: "2026-01-05T10:00:00Z" })]);
    expect(bundle.milestones).toEqual([{ ...launch, releaseOrder: 1 }]);
    expect(bundle.pulls[0]!.milestone).toBe("milestone:1");
  });

  it("names a pull request's commenters among the people", () => {
    const bundle = assemble([pull(2, "m2", { commenters: [person("hedy")] })], []);
    expect(bundle.pulls[0]!.commenters).toEqual(["person:hedy"]);
    expect(bundle.people.map((record) => `${record.id} ${record.releaseOrder}`).sort()).toEqual(["person:ada 2", "person:hedy 2"]);
  });
});
