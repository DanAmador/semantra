import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WDQS_HOST, WdqsThrottledError, WdqsUnavailableError, wdqsFetch } from "./wdqsFetch";

import { clearBackoffGateForTest } from "@/shared/api/backoffGate";
import * as requestScheduler from "@/shared/api/requestScheduler";


const okResponse = (body: unknown = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const statusResponse = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers });

describe("wdqsFetch", () => {
  beforeEach(() => {
    // The module-load `configureHost` registers real WDQS pacing (300ms interval).
    // These tests exercise retry/typed-error behavior, NOT pacing — reset the
    // scheduler to its no-op default so they stay fast. The acquire→release path
    // (and its backoffGate-cooldown check) still runs.
    requestScheduler.__resetSchedulerForTest();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    // Reset the shared cooldown so a throttle reported by one test can't park the next.
    clearBackoffGateForTest();
    requestScheduler.__resetSchedulerForTest();
  });

  it("routes the request through the scheduler (acquire + release)", async () => {
    const release = vi.fn();
    const acquireSpy = vi
      .spyOn(requestScheduler, "acquire")
      .mockResolvedValue(release as unknown as () => void);
    const fetchMock = vi.fn(async () => okResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await wdqsFetch("https://query.wikidata.org/sparql?query=x");

    expect(acquireSpy).toHaveBeenCalledWith(WDQS_HOST, undefined);
    expect(release).toHaveBeenCalledTimes(1);
    expect(response.ok).toBe(true);
    acquireSpy.mockRestore();
  });

  it("retries once after a 429 with Retry-After, then succeeds", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => okResponse({ ok: true }));
    fetchMock
      .mockImplementationOnce(async () => statusResponse(429, { "Retry-After": "1" }))
      .mockImplementationOnce(async () => okResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const promise = wdqsFetch("https://query.wikidata.org/sparql?query=x");
    await vi.advanceTimersByTimeAsync(1000);
    const response = await promise;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(response.ok).toBe(true);
  });

  it("throws WdqsThrottledError with a user-ready message on a second 429", async () => {
    const fetchMock = vi.fn(async () => statusResponse(429, { "Retry-After": "0" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(wdqsFetch("https://query.wikidata.org/sparql?query=x")).rejects.toThrow(
      WdqsThrottledError,
    );
    await expect(wdqsFetch("https://query.wikidata.org/sparql?query=x")).rejects.toThrow(
      "Wikidata is rate-limiting requests right now. Wait a moment and retry.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("waits a capped default when a 503 has no Retry-After header", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => statusResponse(503));
    vi.stubGlobal("fetch", fetchMock);

    const promise = wdqsFetch("https://query.wikidata.org/sparql?query=x");
    // Prevent unhandled rejection warnings before we've had a chance to await/assert.
    promise.catch(() => {});

    await vi.advanceTimersByTimeAsync(2000);

    await expect(promise).rejects.toThrow(WdqsThrottledError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws WdqsUnavailableError immediately on 502/504 without retrying", async () => {
    const fetchMock = vi.fn(async () => statusResponse(504));
    vi.stubGlobal("fetch", fetchMock);

    await expect(wdqsFetch("https://query.wikidata.org/sparql?query=x")).rejects.toThrow(
      WdqsUnavailableError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects with the abort reason (not a throttle error) when aborted during backoff", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => statusResponse(429, { "Retry-After": "5" }));
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const promise = wdqsFetch("https://query.wikidata.org/sparql?query=x", {
      signal: controller.signal,
    });
    promise.catch(() => {});

    await vi.advanceTimersByTimeAsync(100);
    controller.abort(new DOMException("aborted", "AbortError"));

    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes non-ok, non-throttle statuses through as a generic error unchanged", async () => {
    const fetchMock = vi.fn(async () => statusResponse(400));
    vi.stubGlobal("fetch", fetchMock);

    await expect(wdqsFetch("https://query.wikidata.org/sparql?query=x")).rejects.toThrow(
      "Wikidata query failed (400).",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
