/**
 * GitHub's GraphQL API, through the same wrapped `fetch` as the REST client (`githubFetch.ts`): one
 * queue, one token, the same waiting on Retry-After and the same errors for 401, 403 and 404. A
 * POST is never ETag cached. GraphQL answers most failures with 200 and an `errors` list instead, so
 * the ones about the whole repository (not found, refused) or the whole request (out of points)
 * become the REST errors here, which `withGithubAccess` already knows how to move past; the rest
 * come back with whatever data GitHub could answer, for the caller to judge.
 */

import { GithubForbiddenError, GithubNotFoundError, GithubRateLimitError } from "./githubFetch";

export const GITHUB_GRAPHQL_URL = "https://api.github.com/graphql";

export interface GraphqlError {
  type?: string;
  path?: readonly (string | number)[];
  message: string;
}

export interface GraphqlAnswer<T> {
  data: T | null;
  errors: GraphqlError[];
}

export type GithubGraphql = <T>(
  query: string,
  variables?: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<GraphqlAnswer<T>>;

/** An answer GitHub gave with no data at all, or a request it refused outright. */
export class GithubGraphqlError extends Error {
  /** The HTTP status when GitHub refused the request itself: 502 when a query ran past GitHub's ten seconds. */
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "GithubGraphqlError";
    this.status = status;
  }
}

/** Whether `errors` holds one of `type` at exactly `path`. */
export const hasErrorAt = (errors: readonly GraphqlError[], type: string, path: readonly (string | number)[]): boolean =>
  errors.some(
    (error) =>
      error.type === type &&
      error.path?.length === path.length &&
      error.path.every((part, index) => part === path[index]),
  );

/** An error about a top-level field (`repository`), or about no field at all. */
const isTopLevel = (error: GraphqlError): boolean => (error.path?.length ?? 0) <= 1;

export const createGithubGraphql =
  (githubFetch: (input: Request) => Promise<Response>): GithubGraphql =>
  async <T>(query: string, variables: Record<string, unknown> = {}, signal?: AbortSignal) => {
    const response = await githubFetch(
      new Request(GITHUB_GRAPHQL_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, variables }),
        ...(signal ? { signal } : {}),
      }),
    );
    if (!response.ok) {
      throw new GithubGraphqlError(`GitHub GraphQL request failed with status ${response.status}`, response.status);
    }
    const body = (await response.json()) as { data?: T | null; errors?: GraphqlError[] };
    const errors = body.errors ?? [];

    const limited = errors.find((error) => error.type === "RATE_LIMITED");
    if (limited) throw new GithubRateLimitError(Number(response.headers.get("x-ratelimit-reset")) * 1000);
    const notFound = errors.find((error) => error.type === "NOT_FOUND" && isTopLevel(error));
    if (notFound) throw new GithubNotFoundError(notFound.message);
    const forbidden = errors.find((error) => error.type === "FORBIDDEN" && isTopLevel(error));
    if (forbidden) throw new GithubForbiddenError(forbidden.message);
    if (body.data == null && errors.length > 0) throw new GithubGraphqlError(`GitHub GraphQL: ${errors[0]!.message}`);

    return { data: body.data ?? null, errors };
  };
