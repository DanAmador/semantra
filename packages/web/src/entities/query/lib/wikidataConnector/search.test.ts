import { afterEach, describe, expect, it, vi } from "vitest";

import { rankWikidataHits, searchWikidataEntities } from "./search";

import { queryClient } from "@/shared/api/queryClient";


const searchResponse = (hits: Array<{ id: string; label: string; description?: string }>) =>
  new Response(JSON.stringify({ search: hits }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

/**
 * The host binding the palette resolves and hands down. A candidate carries a
 * whole plan, and a plan names the source it runs against, so every call needs
 * one — see the no-host test below for what happens without it.
 */
const source = { sourceId: "wd-1", sourceName: "Wikidata Explorer" };

/**
 * Real `wbsearchentities` hits (language=en, limit=6, type=item), captured 2026-09-27 and
 * trimmed to the fields the ranker reads: API order preserved, `match` included. `match` is
 * what the search actually matched (the label, or one alias), which is how Wikidata ranks
 * "Mount Vesuvius" first for "Vesuvius".
 */
const hit = (id: string, label: string, description: string, match?: { type: string; text: string }) => ({
  id,
  label,
  description,
  match: match ?? { type: "label", text: label },
});

const CHARLES_BABBAGE = [
  hit("Q46633", "Charles Babbage", "English mathematician, philosopher, and engineer (1791–1871)"),
  hit("Q28049734", "Charles Babbage", "painting by Samuel Laurence"),
  hit("Q3276938", "Charles Babbage Institute", "research center at the University of Minnesota"),
  hit("Q55010426", "Charles Babbage", "portrait by M. Salmon"),
  hit("Q96374778", "Charles Babbage Premium", "institution of Electronic and Radio Engineers award"),
  hit("Q52156071", "Charles Babbage, FRS (1792-1871)", "painting"),
];

const VESUVIUS = [
  hit("Q524", "Mount Vesuvius", "active stratovolcano in the Gulf of Naples, Italy", { type: "alias", text: "Vesuvius" }),
  hit("Q2623377", "13897 Vesuvius", "asteroid", { type: "alias", text: "Vesuvius" }),
  hit("Q16746365", "Vesuvius", "episode of How I Met Your Mother (S9 E19)"),
  hit("Q29862786", "Vesuvius", "painting by Jean-Baptiste Camille Corot"),
  hit("Q105457808", "Vesuvius", "1872 article"),
  hit("Q106859287", "Vesuvius", "watercolor by Hercules Brabazon Brabazon"),
];

const SUSHI = [
  hit("Q28453495", "Sushi", "2012 studio album by James Ferraro"),
  hit("Q112865077", "Sushil Singh Chauhan", "researcher (ORCID 0000-0001-6974-4129)"),
  hit("Q46383", "sushi", "portioned prepared vinegared rice topped or rolled with other ingredients"),
  hit("Q10296530", "Sushant Singh Rajput", "Indian actor (1986-2020)", { type: "alias", text: "Sushi" }),
  hit("Q131565138", "Sushi", "2022 song by Vald"),
  hit("Q2369635", "Sushil", "male given name"),
];

const EINSTEIN = [
  hit("Q16834800", "Einstein", "family name"),
  hit("Q937", "Albert Einstein", "German-born theoretical physicist (1879–1955)", { type: "alias", text: "Einstein" }),
  hit("Q901448", "einstein", "obsolete unit measuring either one mole of photons or the energy of one mole of photons"),
  hit("Q1309274", "Einstein", "mountain of the Allgäu Alps in Tyrol, Austria"),
  hit("Q26854017", "Einstein / Instituto de Ensino e Pesquisa Albert Einstein", "journal"),
  hit("Q1892", "einsteinium", "chemical element with symbol Es and atomic number 99"),
];

const MERCURY = [
  hit("Q613883", "Mercury", "automobile marque of the Ford Motor Company"),
  hit("Q1231263", "Mercury", "commune in Savoie, France"),
  hit("Q308", "Mercury", "first planet from the Solar System and smallest among all, tellurian and with extreme temperatures"),
  hit("Q165745", "Mercury Records", "American record label"),
  hit("Q925", "mercury", "chemical element with symbol Hg and atomic number 80"),
  hit("Q60009810", "Mercury", "male given name"),
];

const PARIS = [
  hit("Q90", "Paris", "capital and most populous city in France"),
  hit("Q483020", "Paris Saint-Germain FC", "association football club in Paris, France having two UCL"),
  hit("Q830149", "Paris", "city in and county seat of Lamar County, Texas, United States"),
  hit("Q18331346", "Paris", "family name"),
  hit("Q162121", "Paris", "genus of plants"),
  hit("Q3181341", "Paris", "county seat of Bourbon County, Kentucky, United States"),
];

const ids = (hits: Array<{ id?: string }>) => hits.map((h) => h.id);

/** The node kinds on screen once Ada Lovelace's neighbourhood has loaded (it includes her portraits). */
const ADA_NEIGHBOURHOOD_KINDS = new Set(["human", "painting", "award", "occupation", "city", "country"]);

describe("rankWikidataHits", () => {
  // The live misrank this ranking is built around: with Ada's neighbourhood on screen the
  // scene has a `painting` kind, and the old scene-kind tier outranked everything else, so a
  // portrait of Babbage led the list and one Enter ran it.
  it("keeps the mathematician first for \"Charles Babbage\" even with paintings in the scene", () => {
    const ranked = rankWikidataHits("Charles Babbage", CHARLES_BABBAGE, ADA_NEIGHBOURHOOD_KINDS);
    expect(ranked[0]?.id).toBe("Q46633");
    // And the portraits don't jump the other exact matches' order either.
    expect(ids(ranked).indexOf("Q28049734")).toBeGreaterThan(0);
  });

  it("puts an exact name match (label or alias) above partial matches, whatever the API order", () => {
    // Wikidata's own order, with the club moved to the front: a partial match never leads.
    const clubFirst = [PARIS[1]!, PARIS[0]!, ...PARIS.slice(2)];
    expect(rankWikidataHits("Paris", clubFirst)[0]?.id).toBe("Q90");
    // An ALIAS that equals the search is an exact match: Mount Vesuvius wins, with no scene help.
    expect(rankWikidataHits("Vesuvius", VESUVIUS)[0]?.id).toBe("Q524");
    // Case never decides exactness.
    expect(rankWikidataHits("paris", PARIS)[0]?.id).toBe("Q90");
  });

  it("keeps Wikidata's order when it already leads with the obvious entity", () => {
    expect(rankWikidataHits("Paris", PARIS)[0]?.id).toBe("Q90");
    expect(rankWikidataHits("Vesuvius", VESUVIUS, new Set(["volcano"]))[0]?.id).toBe("Q524");
  });

  it("lets a far older entity overtake a recent homonym the API put first", () => {
    // The QID number is a notability proxy (old items came from Wikipedia articles; recent
    // ones are mostly bulk imports), strong enough to beat one API place per tenfold age gap.
    expect(rankWikidataHits("sushi", SUSHI)[0]?.id).toBe("Q46383");
    expect(rankWikidataHits("Mercury", MERCURY)[0]?.id).toBe("Q308");
  });

  it("puts name and index items (family name, given name) below real entities with that name", () => {
    const ranked = rankWikidataHits("Einstein", EINSTEIN);
    expect(ranked[0]?.id).toBe("Q937");
    expect(ids(ranked).indexOf("Q16834800")).toBeGreaterThan(ids(ranked).indexOf("Q1309274"));
  });

  describe("scene-kind affinity only breaks near-ties", () => {
    // Two exact matches, adjacent in the API's order, of the same age: a genuine near-tie.
    const nearTie = [
      hit("Q1000001", "Mercury", "Roman god of commerce"),
      hit("Q1000002", "Mercury", "genus of plants"),
    ];

    it("promotes the hit whose text names a kind already in the scene", () => {
      expect(rankWikidataHits("Mercury", nearTie)[0]?.id).toBe("Q1000001");
      expect(rankWikidataHits("Mercury", nearTie, new Set(["genus"]))[0]?.id).toBe("Q1000002");
    });

    it("matches a scene kind in the label too, not only the description", () => {
      const labelled = [
        hit("Q2000001", "Etna", "comune in Sicily", { type: "label", text: "Etna" }),
        hit("Q2000002", "Mount Etna volcano", "stratovolcano in Sicily", { type: "alias", text: "Etna" }),
      ];
      expect(rankWikidataHits("Etna", labelled, new Set(["mount"]))[0]?.id).toBe("Q2000002");
    });

    it("never lifts a partial match above an exact one", () => {
      const ranked = rankWikidataHits("Paris", PARIS, new Set(["association football club"]));
      expect(ranked[0]?.id).toBe("Q90");
    });

    it("never overturns a clear lead, however many scene kinds match", () => {
      const everything = new Set(["painting", "portrait", "research center", "award"]);
      expect(rankWikidataHits("Charles Babbage", CHARLES_BABBAGE, everything)[0]?.id).toBe("Q46633");
    });
  });

  it("lets an old QID nudge a few places but never overturn a clear API lead", () => {
    // Same name tier, no scene kinds. Wikidata puts the recent item first and an ancient
    // homonym last; the QID gap is ~6 orders of magnitude, which used to outweigh 5 places.
    const recentFirst = [
      hit("Q500000000", "Aurora", "2031 research vessel"),
      hit("Q600000000", "Aurora", "2032 exhibition"),
      hit("Q700000000", "Aurora", "2033 song"),
      hit("Q800000000", "Aurora", "2034 album"),
      hit("Q900000000", "Aurora", "2035 film"),
      hit("Q500", "Aurora", "minor settlement"),
    ];
    expect(rankWikidataHits("Aurora", recentFirst)[0]?.id).toBe("Q500000000");
    // ...while a gap one or two places wide is still closed (the sushi dish over the album).
    expect(rankWikidataHits("sushi", SUSHI)[0]?.id).toBe("Q46383");
  });

  it("keeps API order for hits it cannot tell apart", () => {
    const noIds = [{ label: "a" }, { label: "b" }, { label: "c" }];
    expect(rankWikidataHits("x", noIds).map((h) => h.label)).toEqual(["a", "b", "c"]);
  });

  it("falls back to the label when a hit carries no `match` field", () => {
    const bare = [
      { id: "Q5000000", label: "Ada Lovelace Day", description: "observance" },
      { id: "Q7259", label: "Ada Lovelace", description: "English mathematician (1815–1852)" },
    ];
    expect(rankWikidataHits("Ada Lovelace", bare)[0]?.id).toBe("Q7259");
  });
});

describe("searchWikidataEntities", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    queryClient.clear();
  });

  it("dedups two concurrent identical searches into a single network fetch", async () => {
    const fetchMock = vi.fn(async () =>
      searchResponse([{ id: "Q4915", label: "DNA", description: "molecule" }]),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const controllerA = new AbortController();
    const controllerB = new AbortController();

    const [resultA, resultB] = await Promise.all([
      searchWikidataEntities({ query: "dna", signal: controllerA.signal, source }),
      searchWikidataEntities({ query: "dna", signal: controllerB.signal, source }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resultA).toEqual(resultB);
    expect(resultA[0]?.id).toBe("wikidata-search:Q4915");
  });

  it("returns [] without throwing when the caller's signal is already aborted", async () => {
    const fetchMock = vi.fn(async () =>
      searchResponse([{ id: "Q4915", label: "DNA" }]),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    controller.abort();

    await expect(
      searchWikidataEntities({ query: "dna", signal: controller.signal, source }),
    ).resolves.toEqual([]);
  });

  it("a second search for a different term issues a new network fetch", async () => {
    const fetchMock = vi.fn(async () =>
      searchResponse([{ id: "Q4915", label: "DNA" }]),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    await searchWikidataEntities({ query: "dna", signal: controller.signal, source });
    await searchWikidataEntities({ query: "rna", signal: controller.signal, source });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("includes Api-User-Agent header in path search requests", async () => {
    const fetchMock = vi.fn(async () =>
      searchResponse([{ id: "Q1", label: "A" }, { id: "Q2", label: "B" }]),
    ) as unknown as typeof fetch;
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    await searchWikidataEntities({ query: "a → b", signal: controller.signal, source });

    expect(fetchMock).toHaveBeenCalled();
    const searchCalls = vi.mocked(fetchMock).mock.calls.filter((call) => {
      const url = String(call[0]);
      return url.includes("search");
    });
    expect(searchCalls.length).toBeGreaterThan(0);
    const [_url, init] = searchCalls[0]!;
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.["Api-User-Agent"]).toBeDefined();
    expect(headers?.["Api-User-Agent"]).toContain("SemanticGraphDemo");
  });

  // The import path. A palette entity hit must produce a RUNNABLE instruction:
  // `runNamedQuery` executes `producer.plan`, so a candidate that carries
  // anything else (as the old `connectorSeed` generator did) dereferences
  // `undefined` and the node never arrives. These pin the shape end to end.
  it("mints a runnable depth-0 lookup plan bound to the host source", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        searchResponse([{ id: "Q7259", label: "Ada Lovelace", description: "mathematician" }])
      ) as unknown as typeof fetch
    );

    const [candidate] = await searchWikidataEntities({
      query: "ada lovelace",
      signal: new AbortController().signal,
      source,
    });

    expect(candidate?.commands[0]).toMatchObject({
      family: "remote",
      proposal: {
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "wd-1",
          sourceName: "Wikidata Explorer",
          operation: {
            kind: "lookup",
            entity: { id: "Q7259", label: "Ada Lovelace" },
            depth: 0,
          },
        },
        unresolved: [],
      },
    });
  });

  it("prints the entity hit's canonical text so a click and a typed `find` are one artifact", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => searchResponse([{ id: "Q7259", label: "Ada Lovelace" }])) as unknown as typeof fetch
    );

    const [candidate] = await searchWikidataEntities({
      query: "ada lovelace",
      signal: new AbortController().signal,
      source,
    });
    const command = candidate?.commands[0];

    expect(command?.family === "remote" && command.proposal.canonicalText).toBe("find Ada Lovelace (Q7259)");
  });

  it("offers nothing when no source hosts the connector, rather than a row that fails on Enter", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => searchResponse([{ id: "Q7259", label: "Ada Lovelace" }])) as unknown as typeof fetch
    );

    await expect(
      searchWikidataEntities({ query: "ada lovelace", signal: new AbortController().signal })
    ).resolves.toEqual([]);
  });

  it("mints a path plan whose intent drives beam mode, with no separate mode field to contradict it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => searchResponse([{ id: "Q7430", label: "DNA" }])) as unknown as typeof fetch
    );

    const [candidate] = await searchWikidataEntities({
      query: 'fetch path Q7430 to Q7371 "shared discoverers"',
      signal: new AbortController().signal,
      source,
    });
    const command = candidate?.commands[0];

    expect(command?.family === "remote" && command.proposal.plan.operation).toMatchObject({
      kind: "path",
      sources: [{ id: "Q7430" }],
      targets: [{ id: "Q7371" }],
      semantic: { intent: "shared discoverers" },
    });
  });
});
