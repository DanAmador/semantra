import { describe, expect, it, vi } from "vitest";

import { createGithubFetch, GithubForbiddenError, GithubNotFoundError, GithubRateLimitError } from "./githubFetch";
import { createGithubGraphql, GithubGraphqlError, hasErrorAt } from "./githubGraphql";

const json = (body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...headers } });

const setup = (respond: (request: Request) => Response) => {
  const seen: { request: Request; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const request = input as Request;
    seen.push({ request, body: await request.clone().json() });
    return respond(request);
  });
  const githubFetch = createGithubFetch({
    getToken: async () => "tok",
    fetch: fetchMock as unknown as typeof fetch,
    cache: { get: async () => undefined, set: async () => {} },
    sleep: async () => {},
  });
  return { graphql: createGithubGraphql(githubFetch), seen };
};

describe("createGithubGraphql", () => {
  it("POSTs the query and its variables to GitHub's GraphQL endpoint with the token, and answers its data", async () => {
    const { graphql, seen } = setup(() => json({ data: { repository: { name: "demo" } } }));
    const answer = await graphql<{ repository: { name: string } }>("query($n:String!){ repository { name } }", { n: "demo" });

    expect(answer).toEqual({ data: { repository: { name: "demo" } }, errors: [] });
    expect(seen[0]!.request.method).toBe("POST");
    expect(seen[0]!.request.url).toBe("https://api.github.com/graphql");
    expect(seen[0]!.request.headers.get("authorization")).toBe("Bearer tok");
    expect(seen[0]!.body).toEqual({ query: "query($n:String!){ repository { name } }", variables: { n: "demo" } });
  });

  it("throws GithubNotFoundError when GitHub can't resolve the repository, so access moves on to the next token", async () => {
    const { graphql } = setup(() =>
      json({
        data: { repository: null },
        errors: [{ type: "NOT_FOUND", path: ["repository"], message: "Could not resolve to a Repository with the name 'octo/nope'." }],
      }),
    );
    await expect(graphql("query{ repository { name } }")).rejects.toBeInstanceOf(GithubNotFoundError);
  });

  it("throws GithubForbiddenError when the repository is refused, and GithubRateLimitError when out of points", async () => {
    const forbidden = setup(() =>
      json({ data: { repository: null }, errors: [{ type: "FORBIDDEN", path: ["repository"], message: "Resource not accessible by integration" }] }),
    );
    await expect(forbidden.graphql("query{ repository { name } }")).rejects.toBeInstanceOf(GithubForbiddenError);

    const limited = setup(() =>
      json({ data: null, errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] }, { "x-ratelimit-reset": "2000" }),
    );
    const error = await limited.graphql("query{ viewer { login } }").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).resetAt).toBe(2_000_000);
  });

  it("answers errors deeper than the repository with whatever data came, for the caller to judge", async () => {
    const errors = [{ type: "FORBIDDEN", path: ["repository", "issues"], message: "Resource not accessible by integration" }];
    const { graphql } = setup(() => json({ data: { repository: { name: "demo", issues: null } }, errors }));
    const answer = await graphql<{ repository: { name: string; issues: null } }>("query{ repository { name issues { totalCount } } }");
    expect(answer.data?.repository.name).toBe("demo");
    expect(hasErrorAt(answer.errors, "FORBIDDEN", ["repository", "issues"])).toBe(true);
    expect(hasErrorAt(answer.errors, "FORBIDDEN", ["repository"])).toBe(false);
  });

  it("throws with GitHub's words when an answer has errors and no data at all", async () => {
    const { graphql } = setup(() => json({ errors: [{ message: "Parse error on \"}\"" }] }));
    await expect(graphql("query{ }")).rejects.toEqual(new GithubGraphqlError("GitHub GraphQL: Parse error on \"}\""));
  });
});
