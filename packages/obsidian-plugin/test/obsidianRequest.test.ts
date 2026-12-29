// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { obsidianRequest } from "../src/host/obsidianRequest";

/** Obsidian's own types, by way of the one function that takes them. */
type AskObsidian = Parameters<typeof obsidianRequest>[0];
type RequestUrlParam = Parameters<AskObsidian>[0];
type RequestUrlResponse = Awaited<ReturnType<AskObsidian>>;

const answer = (status: number, text = "", headers: Record<string, string> = {}): RequestUrlResponse => ({
  status,
  headers,
  text,
  json: null,
  arrayBuffer: new TextEncoder().encode(text).buffer as ArrayBuffer,
});

describe("obsidianRequest", () => {
  it("answers as fetch does: status, headers and body, an error status included", async () => {
    const ask = vi.fn(async (_: RequestUrlParam) => answer(429, '{"slow":true}', { "retry-after": "3" }));
    const response = await obsidianRequest(ask)("https://example.org/a?b=c", { headers: { Accept: "application/json" } });
    expect([response.ok, response.status, response.headers.get("retry-after")]).toEqual([false, 429, "3"]);
    expect(await response.json()).toEqual({ slow: true });
    expect(ask.mock.calls[0]![0]).toMatchObject({ url: "https://example.org/a?b=c", method: "GET", headers: { accept: "application/json" }, throw: false });
  });

  it("sends a body and its type, given an address or a Request", async () => {
    const ask = vi.fn(async (_: RequestUrlParam) => answer(204));
    const send = obsidianRequest(ask);
    await send("https://example.org/", { method: "POST", body: "query=x", headers: { "Content-Type": "text/plain" } });
    expect((await send(new Request("https://example.org/", { method: "POST", body: "query=x" }))).status).toBe(204);
    for (const [param] of ask.mock.calls) expect(new TextDecoder().decode(param.body as ArrayBuffer)).toBe("query=x");
    expect(ask.mock.calls[0]![0].headers).toEqual({ "content-type": "text/plain" });
  });

  it("lets go of a request that is stopped, and sends none that was stopped before", async () => {
    const ask = vi.fn(() => new Promise<RequestUrlResponse>(() => undefined));
    const stop = new AbortController();
    const waiting = obsidianRequest(ask)("https://example.org/", { signal: stop.signal });
    stop.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    ask.mockClear();
    await expect(obsidianRequest(ask)("https://example.org/", { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(ask).not.toHaveBeenCalled();
  });

  it("says no answer the way fetch does", async () => {
    const offline = obsidianRequest(() => Promise.reject(new Error("net::ERR_INTERNET_DISCONNECTED")));
    await expect(offline("https://example.org/")).rejects.toBeInstanceOf(TypeError);
  });
});
