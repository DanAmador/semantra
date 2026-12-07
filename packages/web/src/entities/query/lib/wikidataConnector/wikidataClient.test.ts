import { afterEach, describe, expect, it, vi } from "vitest";

import { WIKIMEDIA_API_USER_AGENT } from "./sparql";
import { wikidataClient } from "./wikidataClient";

import { queryClient } from "@/shared/api/queryClient";


const jsonResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });

describe("wikidataClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    // Summaries are cached via the shared query client; clear so each test's
    // mock is exercised in isolation.
    queryClient.clear();
  });

  it("maps extract and desktop URL from the Wikipedia summary response", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        extract: "Douglas Adams was an English author.",
        content_urls: {
          desktop: { page: "https://en.wikipedia.org/wiki/Douglas_Adams" },
        },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getWikipediaSummary("Douglas Adams")).resolves.toEqual({
      extract: "Douglas Adams was an English author.",
      desktopUrl: "https://en.wikipedia.org/wiki/Douglas_Adams",
    });
  });

  it("includes Api-User-Agent header in the Wikipedia summary request", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        extract: "Douglas Adams was an English author.",
        content_urls: {
          desktop: { page: "https://en.wikipedia.org/wiki/Douglas_Adams" },
        },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await wikidataClient.getWikipediaSummary("Douglas Adams");

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("en.wikipedia.org"),
      expect.objectContaining({
        headers: expect.objectContaining({
          "Api-User-Agent": WIKIMEDIA_API_USER_AGENT,
        }),
      }),
    );
  });

  it("throws a status-specific error for non-ok responses", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ detail: "rate limited" }, { status: 429 }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getWikipediaSummary("Douglas Adams")).rejects.toThrow(
      "Wikipedia summary failed (429)",
    );
  });

  it("returns an undefined desktop URL when the response omits content_urls", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ extract: "No link payload here." }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getWikipediaSummary("Example")).resolves.toEqual({
      extract: "No link payload here.",
      desktopUrl: undefined,
    });
  });
});

const entityMetaResponse = (
  qid: string,
  entity:
    | {
        labels?: Record<string, { value: string }>;
        descriptions?: Record<string, { value: string }>;
        aliases?: Record<string, Array<{ value: string }>>;
      }
    | { missing: string }
    | null,
) =>
  jsonResponse({
    entities: entity === null ? {} : { [qid]: entity },
  });

describe("wikidataClient.getEntityMeta", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    queryClient.clear();
  });

  it("returns the en label and description when present", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q42", {
        labels: { en: { value: "Douglas Adams" } },
        descriptions: { en: { value: "English author" } },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q42")).resolves.toEqual({
      label: "Douglas Adams",
      description: "English author",
    });
  });

  it("resolves the label from an alias when no en/mul label exists", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q999", {
        aliases: { en: [{ value: "The Nickname" }] },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q999")).resolves.toEqual({
      label: "The Nickname",
      description: undefined,
    });
  });

  it("leaves the label undefined when no label, alias, or enwiki title exists", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q1", { descriptions: { en: { value: "a thing" } } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q1")).resolves.toEqual({
      label: undefined,
      description: "a thing",
    });
  });

  it("falls back to the mul description when en is absent", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q2", {
        labels: { en: { value: "Thing" } },
        descriptions: { mul: { value: "descripción" } },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q2")).resolves.toEqual({
      label: "Thing",
      description: "descripción",
    });
  });

  it("returns undefined for a missing entity", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q0", { missing: "" }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q0")).resolves.toBeUndefined();
  });

  it("returns undefined when the entity key is absent from the response", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q7", null),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q7")).resolves.toBeUndefined();
  });

  it("includes Api-User-Agent header in the entity meta request", async () => {
    const fetchMock = vi.fn(async () =>
      entityMetaResponse("Q42", {
        labels: { en: { value: "Douglas Adams" } },
        descriptions: { en: { value: "English author" } },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await wikidataClient.getEntityMeta("Q42");

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("wikidata.org"),
      expect.objectContaining({
        headers: expect.objectContaining({
          "Api-User-Agent": WIKIMEDIA_API_USER_AGENT,
        }),
      }),
    );
  });

  it("throws a status-specific error for non-ok responses", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: "bad" }, { status: 500 }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEntityMeta("Q42")).rejects.toThrow(
      "Wikidata entity meta failed (500)",
    );
  });
});

describe("wikidataClient.getEnwikiTitle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    queryClient.clear();
  });

  it("resolves the enwiki sitelink title for a QID", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        entities: {
          Q937: { sitelinks: { enwiki: { site: "enwiki", title: "Albert Einstein" } } },
        },
      }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEnwikiTitle("Q937")).resolves.toBe("Albert Einstein");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("props=sitelinks&sitefilter=enwiki"),
      expect.objectContaining({
        headers: expect.objectContaining({ "Api-User-Agent": WIKIMEDIA_API_USER_AGENT }),
      }),
    );
  });

  it("returns undefined when the entity has no enwiki sitelink", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ entities: { Q937: { sitelinks: {} } } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEnwikiTitle("Q937")).resolves.toBeUndefined();
  });

  it("throws a status-specific error when the sitelink lookup is non-ok", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({}, { status: 500 }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await expect(wikidataClient.getEnwikiTitle("Q937")).rejects.toThrow(
      "Wikidata sitelink lookup failed (500)",
    );
  });
});
