import createClient from "openapi-fetch";

import { createGithubFetch, type GithubFetchDeps } from "./githubFetch";
import { createGithubGraphql, type GithubGraphql } from "./githubGraphql";
import type { paths } from "./githubRest.types";

export const GITHUB_API_URL = "https://api.github.com";

export type GithubClient = ReturnType<typeof createClient<paths>>;

/**
 * A typed client, a page fetcher and GraphQL sharing one wrapped `fetch`, so typed calls, `Link`
 * pages and GraphQL queries wait in the same queue (and the REST ones read the same ETag cache).
 */
export const createGithubClient = (
  deps: GithubFetchDeps,
): {
  client: GithubClient;
  fetchPage: (url: string, signal?: AbortSignal) => Promise<Response>;
  graphql: GithubGraphql;
} => {
  const githubFetch = createGithubFetch(deps);
  const client = createClient<paths>({ baseUrl: GITHUB_API_URL, fetch: githubFetch });

  const fetchPage = (url: string, signal?: AbortSignal): Promise<Response> => {
    // Page URLs come from a response header; refusing other origins keeps the token from ever
    // following a link somewhere else.
    if (new URL(url).origin !== GITHUB_API_URL) {
      return Promise.reject(new Error(`Refusing to follow a GitHub page link to ${url}`));
    }
    return githubFetch(new Request(url, { signal }));
  };

  return { client, fetchPage, graphql: createGithubGraphql(githubFetch) };
};
