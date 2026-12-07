import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveEntityLabel, resolvePathLabels } from "./identity";

import { queryClient } from "@/shared/api/queryClient";


describe("resolveEntityLabel", () => {
  it("prefers the en label over mul, enwiki title, and aliases", () => {
    expect(
      resolveEntityLabel(
        { en: { value: "Douglas Adams" }, mul: { value: "D. Adams" } },
        "Douglas Adams (author)",
        ["DNA"],
      ),
    ).toBe("Douglas Adams");
  });

  it("falls back to the first en/mul alias when labels and enwiki title are all absent", () => {
    expect(resolveEntityLabel(undefined, undefined, ["Nickname", "Alt"])).toBe(
      "Nickname",
    );
  });

  it("prefers the enwiki title over an alias", () => {
    expect(resolveEntityLabel({}, "Wiki Title", ["Alias"])).toBe("Wiki Title");
  });

  it("skips empty alias entries and trims the chosen alias", () => {
    expect(resolveEntityLabel(undefined, undefined, ["   ", " Real Name "])).toBe(
      "Real Name",
    );
  });

  it("returns undefined when nothing resolves", () => {
    expect(resolveEntityLabel(undefined, undefined, [])).toBeUndefined();
  });
});

const labelsResponse = (entities: Record<string, { en?: string; mul?: string }>) =>
  new Response(
    JSON.stringify({
      entities: Object.fromEntries(
        Object.entries(entities).map(([id, labels]) => [
          id,
          {
            labels: {
              ...(labels.en ? { en: { value: labels.en } } : {}),
              ...(labels.mul ? { mul: { value: labels.mul } } : {}),
            },
          },
        ]),
      ),
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );

describe("resolvePathLabels", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    queryClient.clear();
  });

  it("resolves labels for a batch of ids via one fetch", async () => {
    const fetchMock = vi.fn(async () =>
      labelsResponse({ Q1: { en: "Universe" }, Q2: { en: "Earth" } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const labels = await resolvePathLabels(["Q1", "Q2"]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(labels.get("Q1")).toBe("Universe");
    expect(labels.get("Q2")).toBe("Earth");
  });

  it("a repeat call with the same id set (any order) hits cache — zero new network calls", async () => {
    const fetchMock = vi.fn(async () =>
      labelsResponse({ Q1: { en: "Universe" }, Q2: { en: "Earth" } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await resolvePathLabels(["Q1", "Q2"]);
    const labels = await resolvePathLabels(["Q2", "Q1"]); // reordered — key must be order-independent

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(labels.get("Q1")).toBe("Universe");
    expect(labels.get("Q2")).toBe("Earth");
  });

  it("a call with a different id set issues a new network call", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("Q3")) return labelsResponse({ Q3: { en: "Mars" } });
      return labelsResponse({ Q1: { en: "Universe" } });
    }) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await resolvePathLabels(["Q1"]);
    await resolvePathLabels(["Q3"]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to the mul label when en is absent", async () => {
    const fetchMock = vi.fn(async () =>
      labelsResponse({ Q5771800: { mul: "Claudia Sheinbaum" } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const labels = await resolvePathLabels(["Q5771800"]);
    expect(labels.get("Q5771800")).toBe("Claudia Sheinbaum");
  });

  it("includes Api-User-Agent header in label fetch requests", async () => {
    const fetchMock = vi.fn(async () =>
      labelsResponse({ Q1: { en: "Universe" } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    await resolvePathLabels(["Q1"]);

    expect(fetchMock).toHaveBeenCalled();
    const [_url, init] = vi.mocked(fetchMock).mock.calls[0]!;
    expect((init?.headers as Record<string, string> | undefined)?.["Api-User-Agent"]).toContain(
      "SemanticGraphDemo"
    );
  });

  it("resolves to an empty-but-valid map (does not throw) when the caller's signal is aborted post-resolve", async () => {
    const fetchMock = vi.fn(async () =>
      labelsResponse({ Q1: { en: "Universe" } }),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    controller.abort();

    await expect(resolvePathLabels(["Q1"], controller.signal)).resolves.toBeInstanceOf(Map);
  });
});
