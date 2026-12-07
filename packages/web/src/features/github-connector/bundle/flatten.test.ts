import type { GitHubBundle } from "@semantra/core";
import { describe, expect, it } from "vitest";

import type { components } from "../api/githubRest.types";

import {
  type ListedPull,
  UNRELEASED_ID,
  closingIssueNumbers,
  commentedNumber,
  commitRecords,
  issueRecord,
  labelRecord,
  milestoneRow,
  personRecord,
  pullRecord,
  releaseRecords,
  repositoryRecord,
  unreleasedRecord,
  withFirstOrders,
} from "./flatten";

type Schemas = components["schemas"];

// Fixtures carry only the fields the flattener reads.
const user = (login: string) =>
  ({
    login,
    html_url: `https://github.com/${login}`,
    avatar_url: `https://avatars.githubusercontent.com/${login}`,
  }) as Schemas["simple-user"];

const release = (tag: string, fields: Partial<Schemas["release"]> = {}) =>
  ({
    tag_name: tag,
    name: tag,
    body: `Notes for ${tag}.`,
    draft: false,
    prerelease: false,
    published_at: "2026-01-10T10:00:00Z",
    html_url: `https://github.com/acme/rocket/releases/tag/${tag}`,
    ...fields,
  }) as Schemas["release"];

const pull = (number: number, fields: Partial<ListedPull> = {}) =>
  ({
    number,
    title: `Pull ${number}`,
    html_url: `https://github.com/acme/rocket/pull/${number}`,
    merged_at: "2026-01-05T10:00:00Z",
    merge_commit_sha: `m${number}`,
    labels: [],
    user: user("ada"),
    ...fields,
  }) as unknown as ListedPull;

const commit = (sha: string, message: string, author: Schemas["commit"]["author"]) =>
  ({
    sha,
    html_url: `https://github.com/acme/rocket/commit/${sha}`,
    author,
    commit: { message, author: { name: "Somebody", date: "2026-01-04T10:00:00Z" }, committer: null },
  }) as unknown as Schemas["commit"];

const label = (name: string) => ({ name }) as Schemas["pull-request-simple"]["labels"][number];

describe("repositoryRecord", () => {
  it("prefixes the id with repo: and reads the plain fields", () => {
    const repo = {
      full_name: "acme/rocket",
      description: null,
      html_url: "https://github.com/acme/rocket",
      stargazers_count: 42,
    } as Schemas["full-repository"];
    expect(repositoryRecord(repo, "2026-03-02T10:00:00Z")).toEqual({
      id: "repo:acme/rocket",
      name: "acme/rocket",
      description: "",
      url: "https://github.com/acme/rocket",
      stars: 42,
      fetchedAt: "2026-03-02T10:00:00Z",
    });
  });
});

describe("releaseRecords", () => {
  it("drops drafts and orders the rest oldest first with a previous chain", () => {
    const records = releaseRecords("repo:acme/rocket", [
      release("v1.2.0", { draft: true }),
      release("v1.1.0", { name: null, body: null, prerelease: true, published_at: "2026-02-10T10:00:00Z" }),
      release("v1.0.0", { name: "First" }),
    ]);
    expect(records.map((r) => [r.id, r.releaseOrder, r.previous])).toEqual([
      ["release:v1.0.0", 1, undefined],
      ["release:v1.1.0", 2, "release:v1.0.0"],
    ]);
    expect(records[0]).toEqual({
      id: "release:v1.0.0",
      repository: "repo:acme/rocket",
      name: "First",
      tag: "v1.0.0",
      releaseOrder: 1,
      publishedAt: "2026-01-10T10:00:00Z",
      prerelease: false,
      body: "Notes for v1.0.0.",
      url: "https://github.com/acme/rocket/releases/tag/v1.0.0",
    });
    expect(records[1]).toMatchObject({ name: "v1.1.0", body: "", prerelease: true });
    expect(records[0]).not.toHaveProperty("previous");
  });

  it("leaves publishedAt absent when GitHub has none", () => {
    const [record] = releaseRecords("repo:acme/rocket", [release("v1.0.0", { published_at: null })]);
    expect(record).not.toHaveProperty("publishedAt");
  });

  it("does not include the Unreleased stand-in", () => {
    const records = releaseRecords("repo:acme/rocket", [release("v1.0.0")]);
    expect(records.map((r) => r.id)).not.toContain(UNRELEASED_ID);
  });
});

describe("unreleasedRecord", () => {
  it("is the release:unreleased stand-in after the newest release", () => {
    expect(unreleasedRecord("repo:acme/rocket", "release:v1.1.0", 3, "https://github.com/acme/rocket")).toEqual({
      id: UNRELEASED_ID,
      repository: "repo:acme/rocket",
      previous: "release:v1.1.0",
      name: "Unreleased",
      tag: "",
      releaseOrder: 3,
      prerelease: false,
      body: "",
      url: "https://github.com/acme/rocket",
    });
    expect(UNRELEASED_ID).toBe("release:unreleased");
  });

  it("has no previous when there are no releases", () => {
    expect(unreleasedRecord("repo:acme/rocket", undefined, 1, "u")).not.toHaveProperty("previous");
  });
});

describe("pullRecord", () => {
  it("prefixes ids and joins labels", () => {
    const record = pullRecord(pull(812, { labels: [label("feature"), label("ui")] }), "release:v1.0.0", 1);
    expect(record).toEqual({
      id: "pull:812",
      release: "release:v1.0.0",
      author: "person:ada",
      name: "Pull 812",
      number: 812,
      releaseOrder: 1,
      mergedAt: "2026-01-05T10:00:00Z",
      label: "feature",
      labels: "feature, ui",
      url: "https://github.com/acme/rocket/pull/812",
      mergeCommit: "m812",
      commitsLoaded: false,
      assignees: [],
      commenters: [],
      labelIds: ["label:feature", "label:ui"],
      closes: [],
    });
  });

  it("links its assignees and the issues its description closes in this repository", () => {
    const record = pullRecord(
      pull(9, { assignees: [user("linus"), user("grace")], body: "Fixes #5, closes acme/rocket#6 and fixes other/repo#7." }),
      "release:v1.0.0",
      1,
      "acme/rocket",
    );
    expect(record.assignees).toEqual(["person:linus", "person:grace"]);
    expect(record.closes).toEqual(["issue:5", "issue:6"]);
  });

  it("has an empty label, and no author when the user is gone", () => {
    const record = pullRecord(pull(3, { user: null, merge_commit_sha: null }), "release:unreleased", 2);
    expect(record.label).toBe("");
    expect(record.labels).toBe("");
    expect(record.mergeCommit).toBe("");
    expect(record).not.toHaveProperty("author");
  });
});

describe("commitRecords", () => {
  it("keeps the full sha, names it by the first message line, and links GitHub authors only", () => {
    const sha = "6dcb09b5b57875f334f61aebed695e2e4193db5e";
    const records = commitRecords("pull:2", 2, [
      commit(sha, "Seal the valve\n\nLonger body.", user("linus")),
      commit("b2", "Fixup", null),
      commit("b3", "Empty author", {} as Schemas["empty-object"]),
    ]);
    expect(records[0]).toEqual({
      id: `commit:${sha}`,
      pull: "pull:2",
      author: "person:linus",
      name: "Seal the valve",
      sha,
      releaseOrder: 2,
      date: "2026-01-04T10:00:00Z",
      url: `https://github.com/acme/rocket/commit/${sha}`,
    });
    expect(records[1]).not.toHaveProperty("author");
    expect(records[2]).not.toHaveProperty("author");
  });
});

describe("personRecord", () => {
  it("prefixes the id with person: and has no releaseOrder", () => {
    expect(personRecord(user("octocat"))).toEqual({
      id: "person:octocat",
      name: "octocat",
      url: "https://github.com/octocat",
      avatarUrl: "https://avatars.githubusercontent.com/octocat",
    });
  });
});

describe("closingIssueNumbers", () => {
  it("reads GitHub's closing keywords with a number, an owner/repo#number or an issue's address, in this repository only", () => {
    const body = [
      "Closes #1. fixed #2, Resolves: #3",
      "fix ACME/Rocket#4 and resolve https://github.com/acme/rocket/issues/5",
      "fixes other/repo#6, refs #7, prefix#8, fixes #1 again",
    ].join("\n");
    expect(closingIssueNumbers(body, "acme/rocket")).toEqual([1, 2, 3, 4, 5]);
  });

  it("reads nothing from an empty or missing description", () => {
    expect(closingIssueNumbers("", "acme/rocket")).toEqual([]);
    expect(closingIssueNumbers(null, "acme/rocket")).toEqual([]);
  });
});

describe("issueRecord", () => {
  const issue = (number: number, fields: Partial<Schemas["issue"]> = {}) =>
    ({
      number,
      title: `Issue ${number}`,
      html_url: `https://github.com/acme/rocket/issues/${number}`,
      state: "open",
      created_at: "2026-01-02T10:00:00Z",
      closed_at: null,
      comments: 3,
      labels: [{ name: "bug" }, "triage"],
      assignees: [user("linus")],
      user: user("grace"),
      ...fields,
    }) as unknown as Schemas["issue"];

  it("prefixes its ids, links its author, assignees and labels, and leaves its commenters to the comments", () => {
    expect(issueRecord(issue(5, { state: "closed", closed_at: "2026-01-09T10:00:00Z" }), "release:v1.0.0", 1)).toEqual({
      id: "issue:5",
      release: "release:v1.0.0",
      author: "person:grace",
      name: "Issue 5",
      number: 5,
      releaseOrder: 1,
      state: "closed",
      createdAt: "2026-01-02T10:00:00Z",
      closedAt: "2026-01-09T10:00:00Z",
      label: "bug",
      labels: "bug, triage",
      comments: 3,
      url: "https://github.com/acme/rocket/issues/5",
      assignees: ["person:linus"],
      commenters: [],
      labelIds: ["label:bug", "label:triage"],
    });
  });

  it("has no author or closing date when GitHub has none", () => {
    const record = issueRecord(issue(6, { user: null, assignees: undefined, labels: [] }), "release:unreleased", 2);
    expect(record).not.toHaveProperty("author");
    expect(record).not.toHaveProperty("closedAt");
    expect(record.assignees).toEqual([]);
    expect(record.label).toBe("");
  });
});

describe("labelRecord", () => {
  it("prefixes its id, keeps its colour and links its page in the repository", () => {
    expect(labelRecord({ name: "good first issue", color: "7057ff", description: null }, "https://github.com/acme/rocket")).toEqual({
      id: "label:good first issue",
      name: "good first issue",
      color: "7057ff",
      description: "",
      url: "https://github.com/acme/rocket/labels/good%20first%20issue",
    });
  });
});

describe("commentedNumber", () => {
  it("reads the issue or pull request number a comment is on from its issue_url", () => {
    expect(commentedNumber("https://api.github.com/repos/acme/rocket/issues/42")).toBe(42);
    expect(commentedNumber("https://api.github.com/repos/acme/rocket")).toBeNull();
  });
});

describe("withFirstOrders", () => {
  it("gives each person the first release they appear in, and drops people never referenced", () => {
    const person = (login: string) => ({ ...personRecord(user(login)), releaseOrder: 0 });
    const bundle: GitHubBundle = {
      repository: [],
      releases: [],
      pulls: [
        pullRecord(pull(1, { user: user("ada") }), "release:v1.1.0", 2),
        pullRecord(pull(2, { user: user("ada") }), "release:unreleased", 3),
        pullRecord(pull(3, { user: user("linus") }), "release:unreleased", 3),
      ],
      people: [person("ada"), person("linus"), person("grace"), person("ghost")],
      commits: commitRecords("pull:3", 1, [commit("c1", "Early", user("grace"))]),
    };
    const result = withFirstOrders(bundle);
    expect(result.people.map((p) => [p.id, p.releaseOrder])).toEqual([
      ["person:ada", 2],
      ["person:linus", 3],
      ["person:grace", 1],
    ]);
    expect(result.pulls).toBe(bundle.pulls);
  });

  it("counts the issues people opened, were assigned or commented on, and gives labels their first release too", () => {
    const person = (login: string) => ({ ...personRecord(user(login)), releaseOrder: 0 });
    const tag = (name: string) => ({ ...labelRecord({ name, color: "000000", description: "" }, "https://github.com/acme/rocket"), releaseOrder: 0 });
    const bundle: GitHubBundle = {
      repository: [],
      releases: [],
      pulls: [{ ...pullRecord(pull(1, { labels: [label("bug")] }), "release:v1.1.0", 2), commenters: ["person:mia"] }],
      people: [person("ada"), person("grace"), person("linus"), person("mia")],
      commits: [],
      issues: [
        { ...issueRecord({ number: 7, title: "", html_url: "", state: "open", created_at: "", closed_at: null, comments: 0, labels: ["bug", "ui"], assignees: [user("linus")], user: user("grace") } as unknown as Schemas["issue"], "release:v1.0.0", 1), commenters: ["person:mia"] },
      ],
      labels: [tag("bug"), tag("ui"), tag("unused")],
    };
    const result = withFirstOrders(bundle);
    expect(result.people.map((p) => [p.id, p.releaseOrder])).toEqual([
      ["person:ada", 2],
      ["person:grace", 1],
      ["person:linus", 1],
      ["person:mia", 1],
    ]);
    expect(result.labels!.map((l) => [l.id, l.releaseOrder])).toEqual([
      ["label:bug", 1],
      ["label:ui", 1],
    ]);
  });

  it("gives each milestone the first release anything in it came with, and drops milestones nothing is in", () => {
    const stone = (number: number) => ({
      id: `milestone:${number}`,
      name: `M${number}`,
      number,
      state: "open",
      description: "",
      url: "",
      releaseOrder: 0,
    });
    const bundle: GitHubBundle = {
      repository: [],
      releases: [],
      pulls: [{ ...pullRecord(pull(1), "release:v1.1.0", 2), milestone: "milestone:1" }],
      people: [],
      commits: [],
      issues: [
        {
          ...issueRecord({ number: 7, title: "", html_url: "", state: "open", created_at: "", closed_at: null, comments: 0, labels: [], user: null } as unknown as Schemas["issue"], "release:v1.0.0", 1),
          milestone: "milestone:2",
        },
      ],
      milestones: [stone(1), stone(2), stone(3)],
    };
    expect(withFirstOrders(bundle).milestones!.map((m) => [m.id, m.releaseOrder])).toEqual([
      ["milestone:1", 2],
      ["milestone:2", 1],
    ]);
  });
});

describe("milestones from REST", () => {
  const milestone = {
    number: 3,
    title: "Launch",
    html_url: "https://github.com/acme/rocket/milestone/3",
    state: "closed",
    due_on: "2026-02-09T08:00:00Z",
    description: null,
  } as unknown as NonNullable<Schemas["nullable-milestone"]>;

  it("reads a milestone as its row, and pull requests and issues name it", () => {
    expect(milestoneRow(milestone)).toEqual({
      id: "milestone:3",
      name: "Launch",
      number: 3,
      state: "closed",
      dueOn: "2026-02-09T08:00:00Z",
      description: "",
      url: "https://github.com/acme/rocket/milestone/3",
    });
    expect(pullRecord(pull(1, { milestone } as Partial<ListedPull>), "release:v1.0.0", 1).milestone).toBe("milestone:3");
    expect(pullRecord(pull(2), "release:v1.0.0", 1)).not.toHaveProperty("milestone");
    const listed = { number: 7, title: "", html_url: "", state: "open", created_at: "", closed_at: null, comments: 0, labels: [], user: null, milestone };
    expect(issueRecord(listed as unknown as Schemas["issue"], "release:v1.0.0", 1).milestone).toBe("milestone:3");
  });
});
