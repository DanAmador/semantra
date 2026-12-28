/**
 * The `fetch` every GitHub REST call goes through. GitHub asks integrations to send requests one
 * at a time, to use conditional requests (a 304 does not count against the rate limit), and to
 * wait when told to; this wrapper does all three so the callers above it never have to.
 */

import { createStore, get, set, type UseStore } from "idb-keyval";

import { idbAvailable } from "@/shared/api/idbAvailable";
import { sendRequest } from "@/shared/api/network";
import { setTimeout } from "@/shared/lib/timers";


const API_VERSION = "2026-03-10";
const ACCEPT = "application/vnd.github+json";
const MAX_RETRY_AFTER_SECONDS = 60;

/** Response headers worth replaying from the cache; `link` keeps pagination working on a 304. */
const STORED_HEADERS = ["content-type", "etag", "last-modified", "link"] as const;

export interface EtagEntry {
  etag: string;
  body: string;
  headers: Record<string, string>;
}

export interface EtagCache {
  get(key: string): Promise<EtagEntry | undefined>;
  set(key: string, value: EtagEntry): Promise<void>;
}

export interface GithubFetchDeps {
  /** The current access token; `null` sends the request unauthenticated. */
  getToken: () => Promise<string | null>;
  fetch?: typeof fetch;
  /** Defaults to an IndexedDB store, or no cache at all where IndexedDB is missing. */
  cache?: EtagCache;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class GithubRateLimitError extends Error {
  /** Epoch milliseconds after which GitHub accepts requests again. */
  readonly resetAt: number;
  /** The request carried no token: GitHub's limit without one is 60 an hour, per address. */
  readonly anonymous: boolean;

  constructor(resetAt: number, anonymous = false) {
    super(`GitHub rate limit reached. It resets at ${new Date(resetAt).toLocaleTimeString()}.`);
    this.name = "GithubRateLimitError";
    this.resetAt = resetAt;
    this.anonymous = anonymous;
  }
}

/**
 * A 403 that is no rate limit: GitHub refused this token here, such as a GitHub App's token on a
 * repository the App is not installed on. The message keeps GitHub's own words.
 */
export class GithubForbiddenError extends Error {
  constructor(message: string) {
    super(`GitHub refused: ${message}`);
    this.name = "GithubForbiddenError";
  }
}

/** A 401: the token is missing, expired or revoked. */
export class GithubAuthError extends Error {
  constructor(message = "GitHub did not accept the sign-in.") {
    super(message);
    this.name = "GithubAuthError";
  }
}

/** A 404: no such repository, or the App is not installed on it (GitHub answers both the same). */
export class GithubNotFoundError extends Error {
  constructor(message = "GitHub could not find that.") {
    super(message);
    this.name = "GithubNotFoundError";
  }
}

const NO_CACHE: EtagCache = {
  get: async () => undefined,
  set: async () => {},
};

/**
 * The default cache lives in its own IndexedDB database so clearing it never touches anything
 * else. Without IndexedDB (tests, some private windows) every request simply goes out in full.
 */
const createIdbEtagCache = (): EtagCache => {
  if (!idbAvailable()) return NO_CACHE;
  let store: UseStore | null = null;
  const resolveStore = (): UseStore => (store ??= createStore("semantra-github", "etags"));
  return {
    get: (key) => get<EtagEntry>(key, resolveStore()),
    set: (key, value) => set(key, value, resolveStore()),
  };
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Hashed so tokens never sit in IndexedDB keys, and per token so one account's cached
 * response is never replayed to another.
 */
const fingerprintOf = async (token: string | null): Promise<string> => {
  if (!token) return "anon";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest).slice(0, 4), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

const githubMessage = async (response: Response): Promise<string | undefined> => {
  try {
    const body = (await response.clone().json()) as { message?: unknown };
    return typeof body.message === "string" ? body.message : undefined;
  } catch {
    return undefined;
  }
};

const storedHeaders = (response: Response): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const name of STORED_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return headers;
};

export const createGithubFetch = (
  deps: GithubFetchDeps,
): ((input: Request) => Promise<Response>) => {
  const doFetch = deps.fetch ?? sendRequest;
  const cache = deps.cache ?? createIdbEtagCache();
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;

  // A cache failure costs a full request, never the request itself.
  const readCache = async (key: string) => {
    try {
      return await cache.get(key);
    } catch {
      return undefined;
    }
  };
  const writeCache = async (key: string, value: EtagEntry) => {
    try {
      await cache.set(key, value);
    } catch {
      // Ignored on purpose, as above.
    }
  };

  const send = async (input: Request): Promise<Response> => {
    const token = await deps.getToken();
    const headers = new Headers(input.headers);
    headers.set("Accept", ACCEPT);
    headers.set("X-GitHub-Api-Version", API_VERSION);
    if (token) headers.set("Authorization", `Bearer ${token}`);

    const isGet = input.method === "GET";
    const cacheKey = isGet ? `${await fingerprintOf(token)}|${input.url}` : null;
    const cached = cacheKey ? await readCache(cacheKey) : undefined;
    if (cached) headers.set("If-None-Match", cached.etag);

    const request = new Request(input, { headers });
    let response = await doFetch(request.clone());

    if (response.status === 403 || response.status === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      if (Number.isFinite(retryAfter) && retryAfter > 0) {
        // GitHub's secondary limits say how long to wait; one retry after that is enough to
        // ride out a burst, and a second refusal means the wait is longer than a job should sit.
        const waitSeconds = Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS);
        await sleep(waitSeconds * 1000);
        response = await doFetch(request.clone());
        const again = Number(response.headers.get("retry-after"));
        if ((response.status === 403 || response.status === 429) && again > 0) {
          throw new GithubRateLimitError(now() + again * 1000, !token);
        }
      }
    }

    if (response.status === 403 || response.status === 429) {
      if (response.headers.get("x-ratelimit-remaining") === "0") {
        throw new GithubRateLimitError(Number(response.headers.get("x-ratelimit-reset")) * 1000, !token);
      }
      throw new GithubForbiddenError((await githubMessage(response)) ?? `status ${response.status}`);
    }
    if (response.status === 401) {
      throw new GithubAuthError(await githubMessage(response));
    }
    if (response.status === 404) {
      throw new GithubNotFoundError(await githubMessage(response));
    }

    if (response.status === 304 && cached) {
      return new Response(cached.body, { status: 200, headers: cached.headers });
    }

    const etag = response.headers.get("etag");
    if (cacheKey && response.status === 200 && etag) {
      // Reading the body here also keeps the queue honest: the next request waits until this
      // one has fully arrived, not just its headers.
      const body = await response.clone().text();
      await writeCache(cacheKey, { etag, body, headers: storedHeaders(response) });
    }
    return response;
  };

  // One chain per wrapper: each request starts only after the previous one settles. The tail
  // swallows failures so one rejected request does not reject every request queued behind it.
  let tail: Promise<unknown> = Promise.resolve();
  return (input) => {
    const run = tail.then(() => send(input));
    tail = run.catch(() => undefined);
    return run;
  };
};
