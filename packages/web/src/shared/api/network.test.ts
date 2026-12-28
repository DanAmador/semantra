import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { sendRequest } from "./network";

let server: Server | null = null;
afterEach(() => {
  vi.unstubAllGlobals();
  server?.closeAllConnections();
  server?.close();
  server = null;
});

describe("sendRequest", () => {
  it("stops a request that is under way", async () => {
    // Never answers, so only the stop can end the request.
    const reached = new Promise<string>((resolve) => {
      server = createServer(() => resolve("reached"));
      server.listen(0, "127.0.0.1");
    });
    await vi.waitFor(() => expect(server?.listening).toBe(true));
    const stop = new AbortController();
    const answer = sendRequest(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/`, { signal: stop.signal });
    await reached;
    stop.abort();
    await expect(answer).rejects.toMatchObject({ name: "AbortError" });
  });

  it("goes through a fetch that was replaced after the app loaded", async () => {
    const replaced = vi.fn(() => Promise.resolve(new Response("stand-in")));
    vi.stubGlobal("fetch", replaced);
    expect(await (await sendRequest("https://example.org/", { method: "HEAD" })).text()).toBe("stand-in");
    expect(replaced).toHaveBeenCalledWith("https://example.org/", { method: "HEAD" });
  });
});
