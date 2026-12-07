import { afterEach, describe, expect, it, vi } from "vitest";

import { staticFetch } from "./staticFetch";

const SERVER = "http://192.168.2.31:4173";

describe("staticFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves a handled /api/v1 path from the MSW handlers without touching the network", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await staticFetch(new Request(`${SERVER}/api/v1/github/status`));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { configured: boolean };
    expect(body.configured).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns a 503 JSON error for an unhandled /api/v1 path without calling real fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await staticFetch(new Request(`${SERVER}/api/v1/does-not-exist`));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error.message).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("passes a non-API URL straight through to the real fetch", async () => {
    const realResponse = new Response("live", { status: 200 });
    const fetchSpy = vi.fn().mockResolvedValue(realResponse);
    vi.stubGlobal("fetch", fetchSpy);

    const request = new Request("https://www.wikidata.org/wiki/Special:EntityData/Q1.json");
    const res = await staticFetch(request);

    expect(fetchSpy).toHaveBeenCalledWith(request);
    expect(res).toBe(realResponse);
  });
});
