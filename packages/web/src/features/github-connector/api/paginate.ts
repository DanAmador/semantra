/**
 * Pagination by GitHub's `Link` header only. GitHub's page URLs are opaque (some endpoints page
 * by cursor, not number), so the next URL is always the one GitHub hands back, never built here.
 */

const LINK_PART = /<([^>]*)>([^,]*)/g;
const REL = /;\s*rel="?([^";]*)"?/;

export const nextPageUrl = (linkHeader: string | null): string | null => {
  if (!linkHeader) return null;
  for (const [, url, params] of linkHeader.matchAll(LINK_PART)) {
    const rel = REL.exec(params)?.[1];
    if (rel?.split(/\s+/).includes("next")) return url;
  }
  return null;
};

const failed = (response: Response): Error =>
  new Error(`GitHub request failed with status ${response.status}`);

/**
 * Yields the first page's items, then each following page until GitHub stops sending a
 * `rel="next"` link. `first` is an openapi-fetch result, so a failed first request (no `data`)
 * throws rather than looking like an empty list.
 */
export async function* pages<T>(
  first: { data?: T[]; response: Response },
  fetchPage: (url: string, signal?: AbortSignal) => Promise<Response>,
  signal?: AbortSignal,
): AsyncGenerator<T[]> {
  if (!first.data) throw failed(first.response);
  yield first.data;

  let next = nextPageUrl(first.response.headers.get("link"));
  while (next) {
    signal?.throwIfAborted();
    const response = await fetchPage(next, signal);
    if (!response.ok) throw failed(response);
    yield (await response.json()) as T[];
    next = nextPageUrl(response.headers.get("link"));
  }
}
