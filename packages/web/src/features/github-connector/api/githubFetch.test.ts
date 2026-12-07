import { describe, expect, it, vi } from "vitest";

import {
  createGithubFetch,
  GithubAuthError,
  GithubForbiddenError,
  GithubNotFoundError,
  GithubRateLimitError,
  type EtagCache,
  type EtagEntry,
} from "./githubFetch";

const URL_REPO = "https://api.github.com/repos/octo/demo";

const memoryCache = (): EtagCache & { entries: Map<string, EtagEntry> } => {
  const entries = new Map<string, EtagEntry>();
  return {
    entries,
    get: async (key) => entries.get(key),
    set: async (key, value) => {
      entries.set(key, value);
    },
  };
};

const json = (body: unknown, init: ResponseInit = {}): Response =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers as Record<string, string>) },
  });

const setup = (
  respond: (request: Request, call: number) => Response | Promise<Response>,
  token: string | null = "tok",
) => {
  const seen: Request[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const request = input as Request;
    seen.push(request);
    return respond(request, seen.length);
  });
  const cache = memoryCache();
  const sleep = vi.fn(async (_ms: number) => {});
  const githubFetch = createGithubFetch({
    getToken: async () => token,
    fetch: fetchMock as unknown as typeof fetch,
    cache,
    sleep,
    now: () => 1_000_000,
  });
  return { githubFetch, fetchMock, seen, cache, sleep };
};

describe("createGithubFetch", () => {
  it("sets Accept, the API version and the bearer token", async () => {
    const { githubFetch, seen } = setup(() => json({ ok: true }));
    await githubFetch(new Request(URL_REPO));
    const headers = seen[0].headers;
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("x-github-api-version")).toBe("2026-03-10");
    expect(headers.get("authorization")).toBe("Bearer tok");
  });

  it("sends no Authorization header without a token", async () => {
    const { githubFetch, seen } = setup(() => json({ ok: true }), null);
    await githubFetch(new Request(URL_REPO));
    expect(seen[0].headers.has("authorization")).toBe(false);
  });

  it("stores a 200 with an ETag and answers the following 304 from the cache", async () => {
    const link = '<https://api.github.com/repos/octo/demo/pulls?page=2>; rel="next"';
    const { githubFetch, seen, cache } = setup((request, call) =>
      call === 1
        ? json({ name: "demo" }, { headers: { etag: 'W/"abc"', link } })
        : new Response(null, { status: request.headers.get("if-none-match") === 'W/"abc"' ? 304 : 500 }),
    );

    const first = await githubFetch(new Request(URL_REPO));
    expect(await first.json()).toEqual({ name: "demo" });
    expect(seen[0].headers.has("if-none-match")).toBe(false);
    expect(cache.entries.size).toBe(1);
    const [key] = cache.entries.keys();
    expect(key).toMatch(/^[0-9a-f]{8}\|https:\/\/api\.github\.com\/repos\/octo\/demo$/);

    const second = await githubFetch(new Request(URL_REPO));
    expect(seen[1].headers.get("if-none-match")).toBe('W/"abc"');
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ name: "demo" });
    expect(second.headers.get("link")).toBe(link);
  });

  it("keys the cache by an anonymous fingerprint without a token", async () => {
    const { githubFetch, cache } = setup(() => json({}, { headers: { etag: '"e"' } }), null);
    await githubFetch(new Request(URL_REPO));
    expect([...cache.entries.keys()]).toEqual([`anon|${URL_REPO}`]);
  });

  it("does not cache a 200 without an ETag, nor a non-GET", async () => {
    const { githubFetch, cache } = setup((request) =>
      json({}, { headers: request.method === "GET" ? {} : { etag: '"e"' } }),
    );
    await githubFetch(new Request(URL_REPO));
    await githubFetch(new Request(URL_REPO, { method: "POST", body: "{}" }));
    expect(cache.entries.size).toBe(0);
  });

  it("waits out Retry-After and retries once", async () => {
    const { githubFetch, fetchMock, sleep } = setup((_request, call) =>
      call === 1
        ? json({ message: "slow down" }, { status: 429, headers: { "retry-after": "3" } })
        : json({ ok: true }),
    );
    const response = await githubFetch(new Request(URL_REPO));
    expect(response.status).toBe(200);
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caps the Retry-After wait at 60 seconds", async () => {
    const { githubFetch, sleep } = setup((_request, call) =>
      call === 1 ? new Response(null, { status: 403, headers: { "retry-after": "900" } }) : json({}),
    );
    await githubFetch(new Request(URL_REPO));
    expect(sleep).toHaveBeenCalledWith(60_000);
  });

  it("throws a rate-limit error after the one retry is limited again", async () => {
    const { githubFetch, fetchMock } = setup(
      () => new Response(null, { status: 429, headers: { "retry-after": "5" } }),
    );
    const error = await githubFetch(new Request(URL_REPO)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).resetAt).toBe(1_000_000 + 5000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws GithubRateLimitError with resetAt when x-ratelimit-remaining is 0", async () => {
    const { githubFetch, sleep } = setup(() =>
      json(
        { message: "API rate limit exceeded" },
        { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" } },
      ),
    );
    const error = await githubFetch(new Request(URL_REPO)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubRateLimitError);
    expect((error as GithubRateLimitError).resetAt).toBe(1_700_000_000_000);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("throws GitHub's own message on a 403 without limit headers", async () => {
    const { githubFetch } = setup(() =>
      json({ message: "Resource not accessible by integration" }, { status: 403 }),
    );
    const error = await githubFetch(new Request(URL_REPO)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubForbiddenError);
    expect((error as Error).message).toBe("GitHub refused: Resource not accessible by integration");
  });

  it("says whether a rate-limited request carried a token", async () => {
    const limited = () =>
      json({}, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" } });
    const withToken = await setup(limited).githubFetch(new Request(URL_REPO)).catch((e: unknown) => e);
    expect((withToken as GithubRateLimitError).anonymous).toBe(false);
    const without = await setup(limited, null).githubFetch(new Request(URL_REPO)).catch((e: unknown) => e);
    expect((without as GithubRateLimitError).anonymous).toBe(true);
  });

  it("maps 401 to GithubAuthError and 404 to GithubNotFoundError", async () => {
    const auth = setup(() => json({ message: "Bad credentials" }, { status: 401 }));
    await expect(auth.githubFetch(new Request(URL_REPO))).rejects.toBeInstanceOf(GithubAuthError);
    const missing = setup(() => json({ message: "Not Found" }, { status: 404 }));
    await expect(missing.githubFetch(new Request(URL_REPO))).rejects.toBeInstanceOf(
      GithubNotFoundError,
    );
  });

  it("passes other statuses through untouched", async () => {
    const { githubFetch } = setup(() => json({ message: "Validation Failed" }, { status: 422 }));
    const response = await githubFetch(new Request(URL_REPO));
    expect(response.status).toBe(422);
  });

  it("never overlaps requests: the second starts after the first resolves", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const { githubFetch, fetchMock } = setup(async (_request, call) => {
      if (call === 1) await firstGate;
      return json({ call });
    });

    const first = githubFetch(new Request(URL_REPO));
    const second = githubFetch(new Request(`${URL_REPO}/releases`));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    releaseFirst();
    expect(await (await first).json()).toEqual({ call: 1 });
    expect(await (await second).json()).toEqual({ call: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the queue moving after a request fails", async () => {
    const { githubFetch } = setup((_request, call) =>
      call === 1 ? json({ message: "Not Found" }, { status: 404 }) : json({ ok: true }),
    );
    const first = githubFetch(new Request(URL_REPO));
    const second = githubFetch(new Request(URL_REPO));
    await expect(first).rejects.toBeInstanceOf(GithubNotFoundError);
    expect((await second).status).toBe(200);
  });
});

describe("createGithubClient", () => {
  it("sends typed calls and Link pages through the same wrapped fetch", async () => {
    const { createGithubClient } = await import("./githubClient");
    const seen: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(input as Request);
      return json({ full_name: "octo/demo" });
    });
    const { client, fetchPage } = createGithubClient({
      getToken: async () => "tok",
      fetch: fetchMock as unknown as typeof fetch,
      cache: memoryCache(),
    });

    const { data } = await client.GET("/repos/{owner}/{repo}", {
      params: { path: { owner: "octo", repo: "demo" } },
    });
    expect(data?.full_name).toBe("octo/demo");
    await fetchPage(`${URL_REPO}/pulls?page=2`);

    expect(seen.map((r) => r.url)).toEqual([URL_REPO, `${URL_REPO}/pulls?page=2`]);
    expect(seen.every((r) => r.headers.get("authorization") === "Bearer tok")).toBe(true);
  });

  it("refuses to follow a page link off api.github.com", async () => {
    const { createGithubClient } = await import("./githubClient");
    const fetchMock = vi.fn();
    const { fetchPage } = createGithubClient({
      getToken: async () => "tok",
      fetch: fetchMock as unknown as typeof fetch,
      cache: memoryCache(),
    });
    await expect(fetchPage("https://evil.example/steal?page=2")).rejects.toThrow(/Refusing/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
