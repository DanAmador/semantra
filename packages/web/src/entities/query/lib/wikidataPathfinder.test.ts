import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WIKIMEDIA_API_USER_AGENT } from "./wikidataConnector/sparql";
import { WdqsUnavailableError } from "./wikidataConnector/wdqsFetch";
import { buildFrontierQuery, findWikidataPath, loadFrontierChunk } from "./wikidataPathfinder";
import { clearWikidataVectorCache } from "./wikidataVectorClient";

import { clearBackoffGateForTest } from "@/shared/api/backoffGate";
import { queryClient } from "@/shared/api/queryClient";
import { __resetSchedulerForTest } from "@/shared/api/requestScheduler";
import { __resetClockForTest, __setClockForTest } from "@/shared/lib/deterministicClock";

const ENTITY = "http://www.wikidata.org/entity/";

/** A tiny directed graph: Q1 -P10-> Q2 -P20-> Q3 -P30-> Q4. */
const EDGES = [
  { a: "Q1", p: "P10", b: "Q2" },
  { a: "Q2", p: "P20", b: "Q3" },
  { a: "Q3", p: "P30", b: "Q4" },
];

const cell = (id: string) => ({ value: `${ENTITY}${id}` });

/**
 * Mock WDQS: parse the `VALUES ?from { wd:Qn … }` set out of the query and return
 * every incident edge (both directions), mirroring the real frontier query.
 */
const mockFetch = vi.fn(async (url: string) => {
  const query = decodeURIComponent(new URL(url).searchParams.get("query") ?? "");
  const froms = [...query.matchAll(/wd:(Q\d+)/g)].map((m) => m[1]!);
  const fromSet = new Set(froms);
  const bindings: Array<Record<string, { value: string }>> = [];
  for (const from of fromSet) {
    for (const edge of EDGES) {
      if (edge.a === from) {
        bindings.push({ from: cell(from), neighbor: cell(edge.b), pd: { value: `${ENTITY}${edge.p}` }, dir: { value: "out" } });
      }
      if (edge.b === from) {
        bindings.push({ from: cell(from), neighbor: cell(edge.a), pd: { value: `${ENTITY}${edge.p}` }, dir: { value: "in" } });
      }
    }
  }
  return {
    ok: true,
    json: async () => ({ results: { bindings } }),
  } as unknown as Response;
});

const mockFetchForEdges = (
  edges: typeof EDGES,
  scores: Record<string, number> = {}
) =>
  vi.fn(async (url: string) => {
    const parsed = new URL(url);
    if (parsed.hostname === "wd-vectordb.wmcloud.org") {
      const ids = (parsed.searchParams.get("qid") ?? "").split(",").filter(Boolean);
      return {
        ok: true,
        json: async () =>
          ids
            .filter((id) => scores[id] !== undefined)
            .map((id) => ({ QID: id, similarity_score: scores[id] })),
      } as unknown as Response;
    }

    const query = decodeURIComponent(parsed.searchParams.get("query") ?? "");
    const froms = [...query.matchAll(/wd:(Q\d+)/g)].map((m) => m[1]!);
    const fromSet = new Set(froms);
    const bindings: Array<Record<string, { value: string }>> = [];
    for (const from of fromSet) {
      for (const edge of edges) {
        if (edge.a === from) {
          bindings.push({ from: cell(from), neighbor: cell(edge.b), pd: { value: `${ENTITY}${edge.p}` }, dir: { value: "out" } });
        }
        if (edge.b === from) {
          bindings.push({ from: cell(from), neighbor: cell(edge.a), pd: { value: `${ENTITY}${edge.p}` }, dir: { value: "in" } });
        }
      }
    }
    return {
      ok: true,
      json: async () => ({ results: { bindings } }),
    } as unknown as Response;
  });

// findWikidataPath returns a typed outcome; these BFS-mechanics tests only care about
// the found path (or its absence), so unwrap to PathResult | null.
const runPath = async (...args: Parameters<typeof findWikidataPath>) => {
  const result = await findWikidataPath(...args);
  return result.outcome === "found" ? result.path : null;
};

const liveIt = process.env.RUN_LIVE_WIKIDATA === "1" ? it : it.skip;

describe("wikidata bidirectional pathfinder", () => {
  beforeEach(() => {
    // Reset the global scheduler so the WDQS host's real 300ms min-interval doesn't
    // add real delays between frontier expansions in this mocked-WDQS suite.
    __resetSchedulerForTest();
    // Frontier chunk results are now cached in the shared queryClient (see
    // wikidataPathfinder's loadFrontierChunk) -- clear it so one test's fixture
    // graph never leaks a cached row into another test that reuses the same ids.
    queryClient.clear();
  });

  afterEach(() => {
    mockFetch.mockClear();
    clearWikidataVectorCache();
    __resetSchedulerForTest();
    queryClient.clear();
  });

  it("finds a multi-hop shortest path and orders it source→target", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath("Q1", "Q4");
    expect(path?.nodes).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    // Each edge keeps its real triple direction (all `out` here).
    expect(path?.edges).toEqual([
      { subj: "Q1", obj: "Q2", prop: "P10" },
      { subj: "Q2", obj: "Q3", prop: "P20" },
      { subj: "Q3", obj: "Q4", prop: "P30" },
    ]);
    vi.unstubAllGlobals();
  });

  it("returns null when no path exists within the hop budget", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath("Q1", "Q99");
    expect(path).toBeNull();
    vi.unstubAllGlobals();
  });

  it("short-circuits identical endpoints without a query", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath("Q1", "Q1");
    expect(path).toEqual({ nodes: ["Q1"], edges: [] });
    expect(mockFetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("uses semantic beam scores to choose a more topical same-length bridge", async () => {
    const semanticFetch = mockFetchForEdges(
      [
        { a: "Q1", p: "P10", b: "Q2" },
        { a: "Q2", p: "P20", b: "Q4" },
        { a: "Q1", p: "P10", b: "Q3" },
        { a: "Q3", p: "P20", b: "Q4" },
      ],
      { Q2: 0.1, Q3: 0.9 }
    );
    vi.stubGlobal("fetch", semanticFetch);

    const path = await runPath("Q1", "Q4", {
      semanticMode: "beam",
      intent: "topical bridge",
    });

    expect(path?.nodes).toEqual(["Q1", "Q3", "Q4"]);
    vi.unstubAllGlobals();
  });

  it("ranks frontier candidates via an injected scoreSimilarity (no vector network)", async () => {
    // Two equal-length bridges Q1→{Q2|Q3}→Q4; the injected scorer favors Q3.
    const frontierFetch = mockFetchForEdges([
      { a: "Q1", p: "P10", b: "Q2" },
      { a: "Q2", p: "P20", b: "Q4" },
      { a: "Q1", p: "P10", b: "Q3" },
      { a: "Q3", p: "P20", b: "Q4" },
    ]);
    vi.stubGlobal("fetch", frontierFetch);

    const scoreSimilarity = vi.fn(async ({ ids }: { ids: readonly string[] }) =>
      ids.map((id) => ({ id, similarityScore: id === "Q3" ? 0.9 : 0.1 }))
    );

    const path = await runPath("Q1", "Q4", {
      semanticMode: "beam",
      intent: "topical bridge",
      scoreSimilarity,
    });

    expect(scoreSimilarity).toHaveBeenCalled();
    expect(path?.nodes).toEqual(["Q1", "Q3", "Q4"]);
    // The injected scorer fully replaces the default — no vector-DB host fetch.
    const hitVectorHost = frontierFetch.mock.calls.some(([url]) =>
      String(url).includes("wd-vectordb")
    );
    expect(hitVectorHost).toBe(false);
    vi.unstubAllGlobals();
  });

  // Multi-source / multi-target tests

  it("multi-source → single target: finds path from one of several sources", async () => {
    // Graph: Q1→Q2→Q3→Q4. Sources Q99 (unreachable) + Q3. Target Q4; Q3 is one hop away.
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath(["Q99", "Q3"], "Q4");
    expect(path).not.toBeNull();
    expect(path!.nodes).toContain("Q4");
    expect(path!.nodes).toContain("Q3");
    vi.unstubAllGlobals();
  });

  it("single source → multi-target: meets whichever target is reachable", async () => {
    // Graph: Q1→Q2→Q3→Q4. Source Q1. Targets Q99 (unreachable) + Q2.
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath("Q1", ["Q99", "Q2"]);
    expect(path).not.toBeNull();
    expect(path!.nodes).toContain("Q1");
    expect(path!.nodes).toContain("Q2");
    vi.unstubAllGlobals();
  });

  it("multi-source → multi-target: meets in the middle", async () => {
    // Graph: Q1→Q2→Q3→Q4. Sources [Q1, Q99]. Targets [Q4, Q88].
    // Bidirectional BFS from Q1 and Q4 should meet at Q2 or Q3.
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath(["Q1", "Q99"], ["Q4", "Q88"]);
    expect(path).not.toBeNull();
    expect(path!.nodes[0]).toBe("Q1");
    expect(path!.nodes[path!.nodes.length - 1]).toBe("Q4");
    vi.unstubAllGlobals();
  });

  it("trivial overlap: id on both sides returns single-node path without a fetch", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const spy = vi.spyOn(globalThis, "fetch");
    const path = await runPath(["Q1", "Q2"], ["Q99", "Q2"]);
    expect(path).toEqual({ nodes: ["Q2"], edges: [] });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("trivial overlap picks the first source that is also a target (deterministic)", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath(["Q2", "Q3"], ["Q3", "Q2"]);
    // Q2 is first in sources and also in targets → returns Q2.
    expect(path).toEqual({ nodes: ["Q2"], edges: [] });
    vi.unstubAllGlobals();
  });

  it("dedup: duplicate ids on one side don't change the result", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const pathDeduped = await runPath(["Q1", "Q1", "Q1"], "Q4");
    const pathSingle = await runPath("Q1", "Q4");
    expect(pathDeduped?.nodes).toEqual(pathSingle?.nodes);
    vi.unstubAllGlobals();
  });

  it("empty source array returns null without a fetch", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const spy = vi.spyOn(globalThis, "fetch");
    const path = await runPath([], "Q4");
    expect(path).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("empty target array returns null without a fetch", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const spy = vi.spyOn(globalThis, "fetch");
    const path = await runPath("Q1", []);
    expect(path).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("no-path within maxHops returns null for multi-source call", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath(["Q1", "Q2"], "Q99", { maxHops: 2 });
    expect(path).toBeNull();
    vi.unstubAllGlobals();
  });

  it("regression: existing single-string signature still finds the full path", async () => {
    vi.stubGlobal("fetch", mockFetch);
    const path = await runPath("Q1", "Q4");
    expect(path?.nodes).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    vi.unstubAllGlobals();
  });

  // Hub-fair frontier budget (per-node sub-selects)

  it("emits one per-from sub-select carrying LIMIT 1600 for every node in a 5-node chunk (S3)", () => {
    const query = buildFrontierQuery(["Q1", "Q2", "Q3", "Q4", "Q5"], ["P279", "P31"]);
    const binds = [...query.matchAll(/BIND\(wd:Q\d+ AS \?from\)/g)];
    expect(binds).toHaveLength(5);
    const perNodeLimits = [...query.matchAll(/LIMIT 1600/g)];
    expect(perNodeLimits).toHaveLength(5);
    expect(query).toContain("LIMIT 8000");
    expect(query).not.toMatch(/ORDER BY/i);
  });

  // Mock emulates LIMIT semantics per query shape, to distinguish new per-node
  // budgeting (each `from` capped independently) from the old shared cap.
  const limitAwareFetch = (edgesFor: (from: string) => Array<Record<string, { value: string }>>) =>
    vi.fn(async (url: string) => {
      const query = decodeURIComponent(new URL(url).searchParams.get("query") ?? "");
      const bindFroms = [...query.matchAll(/BIND\(wd:(Q\d+) AS \?from\)/g)].map((m) => m[1]!);
      let bindings: Array<Record<string, { value: string }>> = [];
      if (bindFroms.length > 0) {
        const perNode = Math.min(
          ...[...query.matchAll(/LIMIT (\d+)/g)].map((m) => Number(m[1]))
        );
        for (const from of bindFroms) bindings.push(...edgesFor(from).slice(0, perNode));
      } else {
        const froms = [...query.matchAll(/wd:(Q\d+)/g)].map((m) => m[1]!);
        const cap = Number((query.match(/LIMIT (\d+)/) ?? [])[1] ?? 1e9);
        const all: Array<Record<string, { value: string }>> = [];
        for (const from of froms) all.push(...edgesFor(from));
        bindings = all.slice(0, cap);
      }
      return { ok: true, json: async () => ({ results: { bindings } }) } as unknown as Response;
    });

  it("hub node capped at its per-node budget doesn't starve a chunk-mate's neighbor (S3)", async () => {
    const row = (from: string, neighbor: string, prop: string, dir: "in" | "out") => ({
      from: cell(from),
      neighbor: cell(neighbor),
      pd: { value: `${ENTITY}${prop}` },
      dir: { value: dir },
    });
    // Hub Q1 has 8001 out-edges (exceeds both the per-node budget and the chunk cap);
    // chunk-mate Q2 has one edge. Under a shared cap Q1's flood would evict Q2's row;
    // per-node budgeting keeps Q2's sub-select independent, so Q2→Q7 survives.
    const dummies = Array.from({ length: 8001 }, (_, i) => `Q8${String(i).padStart(5, "0")}`);
    const edgesFor = (from: string) => {
      if (from === "Q1") return dummies.map((d) => row("Q1", d, "P10", "out"));
      if (from === "Q2") return [row("Q2", "Q7", "P20", "out")];
      if (from === "Q7") return [row("Q7", "Q2", "P20", "in")];
      return [];
    };
    vi.stubGlobal("fetch", limitAwareFetch(edgesFor));

    // Sources [Q1,Q2] form one chunk on the first (tie-broken) fwd expansion; targets
    // [Q7,Q9] keep the frontiers equal so fwd expands.
    const path = await runPath(["Q1", "Q2"], ["Q7", "Q9"]);
    expect(path?.nodes).toEqual(["Q2", "Q7"]);
    vi.unstubAllGlobals();
  });

  it("beam mode selects the same neighbor SET regardless of server row order (S3/WP-R4)", async () => {
    const runBeam = async (
      edges: Array<{ a: string; p: string; b: string }>
    ) => {
      const fetchMock = mockFetchForEdges(edges as typeof EDGES);
      vi.stubGlobal("fetch", fetchMock);
      const scoreSimilarity = vi.fn(async ({ ids }: { ids: readonly string[] }) =>
        ids.map((id) => ({ id, similarityScore: id === "Q3" ? 0.9 : 0.1 }))
      );
      const path = await runPath("Q1", "Q4", {
        semanticMode: "beam",
        intent: "topical bridge",
        scoreSimilarity,
      });
      clearWikidataVectorCache();
      vi.unstubAllGlobals();
      return path;
    };

    // Two equal-length bridges Q1→{Q2|Q3}→Q4; the scorer favors Q3. The same rows
    // arrive in a different order across the two runs — the embedding score, not
    // row order, decides survival, so both pick the same node set {Q1,Q3,Q4}.
    const order1 = [
      { a: "Q1", p: "P10", b: "Q2" },
      { a: "Q2", p: "P20", b: "Q4" },
      { a: "Q1", p: "P10", b: "Q3" },
      { a: "Q3", p: "P20", b: "Q4" },
    ];
    const order2 = [...order1].reverse();

    const pathA = await runBeam(order1);
    const pathB = await runBeam(order2);

    expect(new Set(pathA?.nodes)).toEqual(new Set(["Q1", "Q3", "Q4"]));
    expect(new Set(pathB?.nodes)).toEqual(new Set(pathA?.nodes));
  });

  // Typed outcome distinguishes "no path" from "budget exhausted"

  it("reports notFound when a frontier dries up with no truncation (S4)", async () => {
    // Q99 is isolated; the target frontier empties with nothing ever truncated → an honest "no path".
    vi.stubGlobal("fetch", mockFetch);
    const result = await findWikidataPath("Q1", "Q99");
    expect(result.outcome).toBe("notFound");
    vi.unstubAllGlobals();
  });

  it("reports budgetExceeded when a frontier slice truncates before any meet (S4)", async () => {
    // maxFrontier:1 slices the first expansion (truncation); no path exists, so the
    // missing result is budgetExceeded, not notFound.
    const deadEnd = mockFetchForEdges([{ a: "Q1", p: "P10", b: "Q3" }]);
    vi.stubGlobal("fetch", deadEnd);
    const result = await findWikidataPath(["Q1", "Q2"], ["Q98", "Q99"], {
      maxFrontier: 1,
    });
    expect(result.outcome).toBe("budgetExceeded");
    vi.unstubAllGlobals();
  });

  // Frontier query caching: cache-first, then in-flight dedupe, then fetch, then
  // cache write. `loadFrontierChunk` is the unit this layers over (one chunk of
  // ids + predicate set = one WDQS round-trip), tested directly rather than
  // through the full BFS so id order and concurrency are easy to control.

  describe("frontier query caching", () => {
    it("issues zero new network calls for a repeated identical frontier request", async () => {
      const fetchMock = mockFetchForEdges([{ a: "Q1", p: "P10", b: "Q2" }]);
      vi.stubGlobal("fetch", fetchMock);

      await loadFrontierChunk(["Q1"], ["P10"]);
      await loadFrontierChunk(["Q1"], ["P10"]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    });

    it("hits cache for the same id set and predicate set in a different order", async () => {
      const fetchMock = mockFetchForEdges([
        { a: "Q1", p: "P10", b: "Q2" },
        { a: "Q3", p: "P20", b: "Q4" },
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const first = await loadFrontierChunk(["Q1", "Q3"], ["P10", "P20"]);
      const second = await loadFrontierChunk(["Q3", "Q1"], ["P20", "P10"]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(second).toEqual(first);
      vi.unstubAllGlobals();
    });

    it("dedupes two concurrent identical frontier requests into one network call", async () => {
      const fetchMock = mockFetchForEdges([{ a: "Q1", p: "P10", b: "Q2" }]);
      vi.stubGlobal("fetch", fetchMock);

      const [a, b] = await Promise.all([
        loadFrontierChunk(["Q1"], ["P10"]),
        loadFrontierChunk(["Q1"], ["P10"]),
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(a).toEqual(b);
      vi.unstubAllGlobals();
    });

    it("does not cache a failed request; a subsequent retry hits the network", async () => {
      const failingFetch = vi.fn(async () => {
        throw new Error("network down");
      });
      vi.stubGlobal("fetch", failingFetch);

      await expect(loadFrontierChunk(["Q1"], ["P10"])).rejects.toThrow("network down");
      expect(failingFetch).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();

      const okFetch = mockFetchForEdges([{ a: "Q1", p: "P10", b: "Q2" }]);
      vi.stubGlobal("fetch", okFetch);

      const result = await loadFrontierChunk(["Q1"], ["P10"]);

      expect(okFetch).toHaveBeenCalledTimes(1);
      expect(result.rows.map((r) => r.neighbor)).toEqual(["Q2"]);
      vi.unstubAllGlobals();
    });

    it("propagates a typed WdqsUnavailableError without caching it (502 stays retryable)", async () => {
      const unavailableFetch = vi.fn(
        async () =>
          ({ ok: false, status: 502, headers: new Headers() }) as unknown as Response
      );
      vi.stubGlobal("fetch", unavailableFetch);

      await expect(loadFrontierChunk(["Q1"], ["P10"])).rejects.toBeInstanceOf(
        WdqsUnavailableError
      );
      expect(unavailableFetch).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
      // wdqsFetch reports a real cooldown on 502; clear it so the retry below
      // doesn't wait out the real backoff window (this test only cares that the
      // retry reaches the network, not WDQS's pacing).
      clearBackoffGateForTest();

      const okFetch = mockFetchForEdges([{ a: "Q1", p: "P10", b: "Q2" }]);
      vi.stubGlobal("fetch", okFetch);

      await loadFrontierChunk(["Q1"], ["P10"]);

      expect(okFetch).toHaveBeenCalledTimes(1); // retry actually hit the network
      vi.unstubAllGlobals();
    });

    it("an aborted request rejects without caching; a later retry hits the network", async () => {
      const abortError = new DOMException("Aborted", "AbortError");
      const abortingFetch = vi.fn(async () => {
        throw abortError;
      });
      vi.stubGlobal("fetch", abortingFetch);

      const controller = new AbortController();
      await expect(
        loadFrontierChunk(["Q1"], ["P10"], controller.signal)
      ).rejects.toBe(abortError);
      vi.unstubAllGlobals();

      const okFetch = mockFetchForEdges([{ a: "Q1", p: "P10", b: "Q2" }]);
      vi.stubGlobal("fetch", okFetch);

      const result = await loadFrontierChunk(["Q1"], ["P10"]);

      expect(okFetch).toHaveBeenCalledTimes(1);
      expect(result.rows.map((r) => r.neighbor)).toEqual(["Q2"]);
      vi.unstubAllGlobals();
    });

    it("a cache hit reports the same truncated flag a fresh fetch would (per-node row cap)", async () => {
      // PER_NODE_ROW_LIMIT is FRONTIER_ROW_LIMIT/FRONTIER_CHUNK_SIZE = 8000/5 = 1600.
      // A "from" hitting that raw binding count means WDQS capped its neighbors.
      const dummyNeighbors = Array.from({ length: 1600 }, (_, i) => `Q9${String(i).padStart(6, "0")}`);
      const bindings = dummyNeighbors.map((neighbor) => ({
        from: cell("Q1"),
        neighbor: cell(neighbor),
        pd: { value: `${ENTITY}P10` },
        dir: { value: "out" },
      }));
      const truncatingFetch = vi.fn(
        async () => ({ ok: true, json: async () => ({ results: { bindings } }) }) as unknown as Response
      );
      vi.stubGlobal("fetch", truncatingFetch);

      const first = await loadFrontierChunk(["Q1"], ["P10"]);
      expect(first.truncated).toBe(true);

      const second = await loadFrontierChunk(["Q1"], ["P10"]);
      expect(second.truncated).toBe(true);
      expect(truncatingFetch).toHaveBeenCalledTimes(1); // second call served from cache
      vi.unstubAllGlobals();
    });

    it("full-search caching: a repeated identical path search issues zero new network calls", async () => {
      vi.stubGlobal("fetch", mockFetch);

      await runPath("Q1", "Q4");
      const callsAfterFirstRun = mockFetch.mock.calls.length;
      expect(callsAfterFirstRun).toBeGreaterThan(0);

      const path = await runPath("Q1", "Q4");

      expect(mockFetch.mock.calls.length).toBe(callsAfterFirstRun);
      expect(path?.nodes).toEqual(["Q1", "Q2", "Q3", "Q4"]);
      vi.unstubAllGlobals();
    });
  });

  liveIt("live test: finds a real path between Q42 (Douglas Adams) and Q2498 (Science Fiction) on WDQS", async () => {
    try {
      const vecUrl = "https://wd-vectordb.wmcloud.org/similarity-score/?query=" + encodeURIComponent("science fiction") + "&ids=Q25169,Q145,Q24925&lang=en";
      const vecRes = await fetch(vecUrl, { headers: { "Api-User-Agent": WIKIMEDIA_API_USER_AGENT } });
      if (vecRes.ok) {
        const vecData = await vecRes.json();
        console.log("LIVE WD-VECTORDB SIMILARITY SCORES:", JSON.stringify(vecData, null, 2));
      } else {
        console.error("WD-VECTORDB failed:", vecRes.status, await vecRes.text());
      }
    } catch (e) {
      console.error("WD-VECTORDB error:", e);
    }

    const path = await runPath("Q42", "Q2498", { maxFrontier: 150 });
    console.log("LIVE PATH NODES:", path?.nodes);
    console.log("LIVE PATH EDGES:", path?.edges);
    expect(path).not.toBeNull();
    expect(path!.nodes).toContain("Q42");
    expect(path!.nodes).toContain("Q2498");
  }, 30000);

  /**
   * `maxHops`/`maxFrontier` bound the search SPACE but not the TIME, so a run
   * over high-latency WDQS responses could sit spinning for minutes. The clock
   * is injected here so the deadline is exercised without any real waiting.
   */
  describe("time budget", () => {
    afterEach(() => {
      __resetClockForTest();
    });

    /** A clock that jumps `stepMs` on every read, so N reads simulate N*stepMs elapsed. */
    const advancingClock = (stepMs: number) => {
      let t = 0;
      __setClockForTest({
        now: () => {
          const current = t;
          t += stepMs;
          return current;
        },
      });
    };

    it("reports budgetExceeded (never a false notFound) when the deadline passes", async () => {
      global.fetch = mockFetch as unknown as typeof fetch;
      // Deadline is 20s; each now() read advances 10s, so the search is out of
      // time by its second hop -- before it can walk Q1 -> Q2 -> Q3 -> Q4.
      advancingClock(10_000);

      const result = await findWikidataPath("Q1", "Q4", { timeBudgetMs: 20_000 });

      // The distinction that matters: a path DOES exist here, so claiming
      // "notFound" would be a lie the UI would print as "no path exists".
      expect(result.outcome).toBe("budgetExceeded");
    });

    it("still finds the path when the budget is ample", async () => {
      global.fetch = mockFetch as unknown as typeof fetch;
      // Clock never advances, so the deadline is never reached.
      __setClockForTest({ now: () => 0 });

      const result = await findWikidataPath("Q1", "Q4", { timeBudgetMs: 20_000 });

      expect(result.outcome).toBe("found");
      if (result.outcome === "found") {
        expect(result.path.nodes).toContain("Q1");
        expect(result.path.nodes).toContain("Q4");
      }
    });
  });
});
