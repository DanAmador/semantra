import { describe, expect, it, vi } from "vitest";

import { nextPageUrl, pages } from "./paginate";

const BASE = "https://api.github.com/repositories/1/pulls";

const page = (items: number[], link?: string): Response =>
  new Response(JSON.stringify(items), {
    headers: { "content-type": "application/json", ...(link ? { link } : {}) },
  });

describe("nextPageUrl", () => {
  it("reads rel=next out of a Link header", () => {
    const link = `<${BASE}?state=closed&page=2>; rel="next", <${BASE}?state=closed&page=5>; rel="last"`;
    expect(nextPageUrl(link)).toBe(`${BASE}?state=closed&page=2`);
  });

  it("finds next wherever it sits in the list", () => {
    const link = `<${BASE}?page=1>; rel="prev", <${BASE}?page=3>; rel="next"`;
    expect(nextPageUrl(link)).toBe(`${BASE}?page=3`);
  });

  it("is null on the last page or without a header", () => {
    expect(nextPageUrl(`<${BASE}?page=1>; rel="first", <${BASE}?page=4>; rel="prev"`)).toBeNull();
    expect(nextPageUrl(null)).toBeNull();
    expect(nextPageUrl("")).toBeNull();
  });
});

describe("pages", () => {
  it("yields the first page, then follows rel=next until there is none", async () => {
    const fetchPage = vi.fn(async (url: string) =>
      url.endsWith("page=2") ? page([3, 4], `<${BASE}?page=3>; rel="next"`) : page([5]),
    );
    const first = { data: [1, 2], response: page([1, 2], `<${BASE}?page=2>; rel="next"`) };

    const seen: number[][] = [];
    for await (const items of pages(first, fetchPage)) seen.push(items);

    expect(seen).toEqual([[1, 2], [3, 4], [5]]);
    expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([`${BASE}?page=2`, `${BASE}?page=3`]);
  });

  it("stops after one page when the first response has no next link", async () => {
    const fetchPage = vi.fn();
    const seen: number[][] = [];
    for await (const items of pages({ data: [1], response: page([1]) }, fetchPage)) seen.push(items);
    expect(seen).toEqual([[1]]);
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("throws when the first request failed", async () => {
    const response = new Response("{}", { status: 500 });
    const run = async () => {
      for await (const _items of pages<number>({ response }, vi.fn())) {
        // unreachable
      }
    };
    await expect(run()).rejects.toThrow(/500/);
  });

  it("throws on a failed later page", async () => {
    const fetchPage = vi.fn(async () => new Response("{}", { status: 502 }));
    const first = { data: [1], response: page([1], `<${BASE}?page=2>; rel="next"`) };
    const run = async () => {
      for await (const _items of pages(first, fetchPage)) {
        // drain
      }
    };
    await expect(run()).rejects.toThrow(/502/);
  });

  it("stops when the signal aborts between pages", async () => {
    const controller = new AbortController();
    const fetchPage = vi.fn(async () => page([2], `<${BASE}?page=3>; rel="next"`));
    const first = { data: [1], response: page([1], `<${BASE}?page=2>; rel="next"`) };
    const seen: number[][] = [];
    const run = async () => {
      for await (const items of pages(first, fetchPage, controller.signal)) {
        seen.push(items);
        controller.abort();
      }
    };
    await expect(run()).rejects.toThrow();
    expect(seen).toEqual([[1]]);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});
