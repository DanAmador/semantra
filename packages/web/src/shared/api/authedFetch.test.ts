import { afterEach, describe, expect, it, vi } from "vitest";

const { serverFetchMock } = vi.hoisted(() => ({ serverFetchMock: vi.fn() }));
vi.mock("@/shared/api/serverFetch", () => ({
  serverFetch: serverFetchMock,
}));

vi.mock("@/shared/api/apiClient", () => ({
  resolveAuthHeaders: () => ({ Authorization: "Bearer test-token" }),
}));

import { authedFetch, authedFetchRaw } from "./authedFetch";

describe("authedFetch", () => {
  afterEach(() => {
    serverFetchMock.mockReset();
  });

  it("routes the request through serverFetch (the static-mode switch), not the raw global fetch", async () => {
    serverFetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const body = await authedFetch<{ ok: boolean }>("/sources");

    expect(serverFetchMock).toHaveBeenCalledTimes(1);
    const request = serverFetchMock.mock.calls[0][0] as Request;
    expect(request).toBeInstanceOf(Request);
    expect(request.url).toContain("/api/v1/sources");
    expect(request.headers.get("Authorization")).toBe("Bearer test-token");
    expect(body).toEqual({ ok: true });
  });

  it("throws the server's error message when the response is not ok", async () => {
    serverFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "nope" } }), { status: 500 }),
    );

    await expect(authedFetch("/sources")).rejects.toThrow("nope");
  });

  it("authedFetchRaw returns the raw Response via serverFetch", async () => {
    const response = new Response("binary", { status: 200 });
    serverFetchMock.mockResolvedValue(response);

    const res = await authedFetchRaw("/sources/1/export");

    expect(serverFetchMock).toHaveBeenCalledTimes(1);
    expect(res).toBe(response);
  });
});
