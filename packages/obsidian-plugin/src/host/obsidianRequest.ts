// packages/obsidian-plugin/src/host/obsidianRequest.ts
import type { RequestUrlParam, RequestUrlResponse } from "obsidian";

/** Answers that by the standard carry no body: `Response` refuses one. */
const NO_BODY = new Set([204, 205, 304]);

/** Rejects when the signal stops, with its own reason, as `fetch` does; `forget` takes the listener off again. */
const stopped = (signal: AbortSignal): { promise: Promise<never>; forget: () => void } => {
  let onAbort = (): void => undefined;
  const promise = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason as Error);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return { promise, forget: () => signal.removeEventListener("abort", onAbort) };
};

/**
 * Obsidian's `requestUrl` with the shape of `fetch`, so the app's requests go through Obsidian while the app stays
 * the same code as the website. Two differences: the answer comes whole, not in pieces, and a stopped request is
 * let go of at once here while Obsidian finishes it in the background.
 */
export const obsidianRequest =
  (requestUrl: (param: RequestUrlParam) => Promise<RequestUrlResponse>): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    const { signal } = request;
    signal.throwIfAborted();
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    const stop = stopped(signal);
    try {
      const answer = await Promise.race([
        requestUrl({
          url: request.url,
          method: request.method,
          headers: Object.fromEntries(request.headers),
          ...(body && body.byteLength > 0 ? { body } : {}),
          throw: false,
        }),
        stop.promise,
      ]);
      return new Response(NO_BODY.has(answer.status) ? null : answer.arrayBuffer, { status: answer.status, headers: answer.headers });
    } catch (error) {
      if (signal.aborted) throw error;
      // What `fetch` throws when there is no answer, which the app tells apart from an answer it cannot use.
      throw new TypeError("The request failed.", { cause: error });
    } finally {
      stop.forget();
    }
  };
