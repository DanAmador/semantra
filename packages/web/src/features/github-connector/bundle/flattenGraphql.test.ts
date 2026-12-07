import { describe, expect, it } from "vitest";

import ky from "./__fixtures__/ky-graphql.json";
import { fetchedGraphqlIssue, fetchedGraphqlPull, graphqlPerson, graphqlRelease, graphqlRepository } from "./flattenGraphql";
import type { GqlActor, GqlIssue, GqlPull } from "./graphqlQueries";

const pulls = ky.pulls as unknown as GqlPull[];
const issues = ky.issues as unknown as GqlIssue[];
const byNumber = <T extends { number: number }>(list: T[], number: number): T => list.find((item) => item.number === number)!;

describe("graphqlPerson", () => {
  it("names a user by login, and a bot as REST does, with [bot], so a commit's author is the same person", () => {
    const actor = (typename: string, login: string): GqlActor => ({
      __typename: typename,
      login,
      url: `https://github.com/${login}`,
      avatarUrl: "https://avatars.githubusercontent.com/in/29110?v=4",
    });
    expect(graphqlPerson(actor("User", "sindresorhus"))).toEqual({
      id: "person:sindresorhus",
      name: "sindresorhus",
      url: "https://github.com/sindresorhus",
      avatarUrl: "https://avatars.githubusercontent.com/in/29110?v=4",
    });
    expect(graphqlPerson(actor("Bot", "dependabot"))).toMatchObject({ id: "person:dependabot[bot]", name: "dependabot[bot]" });
  });
});

describe("fetchedGraphqlPull (recorded from sindresorhus/ky)", () => {
  it("reads the pull request, its merge commit, and the issues GitHub records it closes in this repository", () => {
    const pull = fetchedGraphqlPull(byNumber(pulls, 832), "sindresorhus/ky");
    expect(pull).toMatchObject({
      number: 832,
      title: "Fix `beforeRequest` hooks being skipped when a `Request` is returned",
      url: "https://github.com/sindresorhus/ky/pull/832",
      mergedAt: "2026-02-27T14:21:48Z",
      mergeCommit: "aec65dbdb196860260851bb33c0988aa75e9b2a8",
      author: { id: "person:sindresorhus" },
      assignees: [],
      labels: [],
      commenters: [],
      closes: [387],
    });
    expect(pull).not.toHaveProperty("milestone");
  });

  it("leaves out an issue of another repository it closes, and has no merge commit when GitHub sends none", () => {
    const node = {
      ...byNumber(pulls, 832),
      mergeCommit: null,
      closingIssuesReferences: { nodes: [{ number: 9, repository: { nameWithOwner: "someone/else" } }, { number: 387, repository: { nameWithOwner: "Sindresorhus/KY" } }] },
    };
    expect(fetchedGraphqlPull(node, "sindresorhus/ky")).toMatchObject({ mergeCommit: "", closes: [387] });
  });
});

describe("fetchedGraphqlIssue (recorded from sindresorhus/ky)", () => {
  it("reads its milestone, its commenters once each, and the pull requests GitHub records closing it", () => {
    const issue = fetchedGraphqlIssue(byNumber(issues, 387), "sindresorhus/ky");
    expect(issue).toMatchObject({
      number: 387,
      state: "closed",
      author: { id: "person:bisubus" },
      comments: 3,
      labels: [{ name: "enhancement" }, { name: "help wanted" }],
      milestone: { id: "milestone:2", name: "2.0.0", number: 2, state: "open", description: "", url: "https://github.com/sindresorhus/ky/milestone/2" },
      closedBy: [832],
    });
    expect(issue.milestone).not.toHaveProperty("dueOn");
    expect(issue.commenters.map((person) => person.id)).toEqual(["person:sindresorhus", "person:bisubus", "person:sholladay"]);
  });

  it("reads what GitHub recorded mentioning it in this repository, issues and pull requests apart", () => {
    // 836's timeline: issue 762, issue 15 of another repository, pull request 844, issue 843.
    expect(fetchedGraphqlIssue(byNumber(issues, 836), "sindresorhus/ky").mentionedIn).toEqual({ issues: [762, 843], pulls: [844] });
  });
});

describe("graphqlRelease and graphqlRepository", () => {
  it("read GraphQL's release and repository into the fields REST's records are made from", () => {
    expect(
      graphqlRelease({
        tagName: "v2.1.0",
        name: "",
        isDraft: false,
        isPrerelease: true,
        publishedAt: "2026-08-28T13:10:41Z",
        url: "https://github.com/sindresorhus/ky/releases/tag/v2.1.0",
        description: null,
      }),
    ).toEqual({
      tag_name: "v2.1.0",
      name: "",
      draft: false,
      prerelease: true,
      published_at: "2026-08-28T13:10:41Z",
      body: "",
      html_url: "https://github.com/sindresorhus/ky/releases/tag/v2.1.0",
    });
    expect(
      graphqlRepository({ nameWithOwner: "sindresorhus/ky", description: null, url: "https://github.com/sindresorhus/ky", stargazerCount: 17106 }),
    ).toEqual({ full_name: "sindresorhus/ky", description: "", html_url: "https://github.com/sindresorhus/ky", stargazers_count: 17106 });
  });
});
