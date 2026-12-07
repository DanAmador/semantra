import { afterEach, describe, expect, it, vi } from "vitest";

let mockMockApiEnabled = false;
vi.mock("@/shared/config/staticMode", () => ({
  get mockApiEnabled() {
    return mockMockApiEnabled;
  },
}));

const staticFetchMock = vi.fn(async () => new Response("mocked", { status: 200 }));
vi.mock("@/shared/api/mock/staticFetch", () => ({
  staticFetch: staticFetchMock,
}));

import { serverFetch } from "./serverFetch";

describe("serverFetch", () => {
  afterEach(() => {
    mockMockApiEnabled = false;
    staticFetchMock.mockClear();
    vi.unstubAllGlobals();
  });

  it("delegates straight to the real fetch when mocking is not enabled", async () => {
    const realResponse = new Response("real", { status: 200 });
    const fetchSpy = vi.fn().mockResolvedValue(realResponse);
    vi.stubGlobal("fetch", fetchSpy);

    const request = new Request("http://localhost:4000/api/v1/sources");
    const res = await serverFetch(request);

    expect(fetchSpy).toHaveBeenCalledWith(request);
    expect(staticFetchMock).not.toHaveBeenCalled();
    expect(res).toBe(realResponse);
  });

  it("routes through the in-process MSW responder when mocking is enabled, never touching real fetch", async () => {
    mockMockApiEnabled = true;
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const request = new Request("http://localhost:4000/api/v1/sources");
    const res = await serverFetch(request);

    expect(staticFetchMock).toHaveBeenCalledWith(request);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await res.text()).toBe("mocked");
  });
});
