import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Fresh module registry AND fresh IndexedDB per test: the per-(query, entity) score cache
 * and `entityVectorStore` both initialize their IDB/in-memory state once at module scope, so
 * `vi.resetModules()` + a brand-new `IDBFactory` is the only way to get a deterministic
 * cold/warm split. Everything shares one module instance via `load()` inside each test.
 */

const jsonResponse = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });

const errorResponse = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ detail: "error" }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/** Import the client + its collaborators from the same fresh module registry. */
const load = async () => {
  const backoffGate = await import("@/shared/api/backoffGate");
  const requestScheduler = await import("@/shared/api/requestScheduler");
  const entityVectorStore = await import("./embedding/entityVectorStore");
  const client = await import("./wikidataVectorClient");
  // The client's module-load `configureHost` registers the real 800ms pacing for
  // VECTOR_HOST. These tests exercise fetch/caching/typed errors, NOT pacing, so
  // reset the scheduler to its no-op default here — keeping the suite fast while
  // the acquire→release path (and its backoffGate-cooldown check) still runs.
  requestScheduler.__resetSchedulerForTest();
  return { backoffGate, requestScheduler, entityVectorStore, ...client };
};

const qidsFromUrl = (input: RequestInfo | URL): string[] => {
  const raw = new URL(String(input)).searchParams.get("qid");
  return raw ? raw.split(",") : [];
};

/** Drain the fire-and-forget IDB writes (setTimeout(fn, 0) fallback). */
const drainIdle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("wikidataVectorClient", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
  });

  afterEach(async () => {
    await drainIdle();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("scores QIDs and PIDs and requests raw vectors for harvesting", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(async () =>
      jsonResponse([
        { QID: "Q42", similarity_score: 0.91 },
        { PID: "P50", similarity_score: 0.62 },
      ])
    ) as unknown as typeof fetch;

    const scores = await scoreWikidataSimilarity({
      query: "Science fiction",
      ids: ["Q42", "P50"],
      fetchImpl,
    });

    expect(scores).toEqual([
      { id: "P50", similarityScore: 0.62 },
      { id: "Q42", similarityScore: 0.91 },
    ]);
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0]!;
    expect(String(url)).toContain("/similarity-score/");
    // Vectors are always harvested opportunistically.
    expect(new URL(String(url)).searchParams.get("return_vectors")).toBe("true");
    // ids are normalized + globally sorted for stable, order-independent keys.
    expect(new URL(String(url)).searchParams.get("qid")).toBe("P50,Q42");
    expect((init?.headers as Record<string, string>)["Api-User-Agent"]).toContain(
      "SemanticGraphDemo"
    );
  });

  it("routes each fetch through the request scheduler (acquire + release)", async () => {
    const { scoreWikidataSimilarity, requestScheduler, VECTOR_HOST } = await load();

    const release = vi.fn();
    const acquireSpy = vi
      .spyOn(requestScheduler, "acquire")
      .mockResolvedValue(release as unknown as () => void);

    const fetchImpl = vi.fn(async () =>
      jsonResponse([{ QID: "Q42", similarity_score: 0.5 }])
    ) as unknown as typeof fetch;

    await scoreWikidataSimilarity({ query: "sci-fi", ids: ["Q42"], fetchImpl });

    // The pacer gates the fetch for the vector host, and the slot is released.
    expect(acquireSpy).toHaveBeenCalledWith(VECTOR_HOST, undefined);
    expect(release).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("caches per-entity scores: a second identical call makes zero fetches", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(async () =>
      jsonResponse([{ QID: "Q42", similarity_score: 0.91 }])
    ) as unknown as typeof fetch;

    await scoreWikidataSimilarity({
      query: "  Science   Fiction ",
      ids: ["q42"],
      fetchImpl,
    });
    const cached = await scoreWikidataSimilarity({
      query: "science fiction",
      ids: ["Q42"],
      fetchImpl,
    });

    expect(cached).toEqual([{ id: "Q42", similarityScore: 0.91 }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("delta-fetches: adding one id fetches ONLY the new id", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      jsonResponse(qidsFromUrl(input).map((qid) => ({ QID: qid, similarity_score: 0.5 })))
    ) as unknown as typeof fetch;

    await scoreWikidataSimilarity({ query: "sci-fi", ids: ["Q42"], fetchImpl });
    // Q42 sorts before Q7 ("Q4" < "Q7"), so the delta id is Q7.
    const grown = await scoreWikidataSimilarity({
      query: "sci-fi",
      ids: ["Q42", "Q7"],
      fetchImpl,
    });

    expect(grown).toEqual([
      { id: "Q42", similarityScore: 0.5 },
      { id: "Q7", similarityScore: 0.5 },
    ]);
    // Exactly one extra fetch, and it carried ONLY the newly-added id.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(qidsFromUrl(vi.mocked(fetchImpl).mock.calls[1]![0])).toEqual(["Q7"]);
  });

  it("is order-independent: the same ids reversed make zero fetches", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      jsonResponse(qidsFromUrl(input).map((qid) => ({ QID: qid, similarity_score: 0.5 })))
    ) as unknown as typeof fetch;

    await scoreWikidataSimilarity({ query: "sci-fi", ids: ["Q42", "Q7"], fetchImpl });
    await scoreWikidataSimilarity({ query: "sci-fi", ids: ["Q7", "Q42"], fetchImpl });

    // Global sort means the reversed set hit the exact same cache keys.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("harvests vectors from a scored response into entityVectorStore", async () => {
    const { scoreWikidataSimilarity, entityVectorStore } = await load();
    const fetchImpl = vi.fn(async () =>
      jsonResponse([{ QID: "Q42", similarity_score: 0.91, vector: [0.1, 0.2, 0.3] }])
    ) as unknown as typeof fetch;

    await scoreWikidataSimilarity({ query: "sci-fi", ids: ["Q42"], fetchImpl });

    const key = entityVectorStore.vectorKey("wd-vectordb-0.2.1", "all", "Q42");
    const vectors = await entityVectorStore.getVectors([key]);
    const harvested = vectors.get(key);
    expect(harvested).toBeInstanceOf(Float32Array);
    expect(Array.from(harvested!)).toEqual([
      Math.fround(0.1),
      Math.fround(0.2),
      Math.fround(0.3),
    ]);
  });

  it("harvests via the `embedding` field name too, and a missing vector never fails scoring", async () => {
    const { scoreWikidataSimilarity, entityVectorStore } = await load();
    const fetchImpl = vi.fn(async () =>
      jsonResponse([
        { QID: "Q42", similarity_score: 0.9, embedding: [1, 0] },
        { QID: "Q7", similarity_score: 0.4 }, // no vector field — must still score
      ])
    ) as unknown as typeof fetch;

    const scores = await scoreWikidataSimilarity({
      query: "sci-fi",
      ids: ["Q42", "Q7"],
      fetchImpl,
    });

    expect(scores).toEqual([
      { id: "Q42", similarityScore: 0.9 },
      { id: "Q7", similarityScore: 0.4 },
    ]);
    const vk = (id: string) => entityVectorStore.vectorKey("wd-vectordb-0.2.1", "all", id);
    const vectors = await entityVectorStore.getVectors([vk("Q42"), vk("Q7")]);
    expect(vectors.has(vk("Q42"))).toBe(true);
    expect(vectors.has(vk("Q7"))).toBe(false);
  });

  it("returns partial scores when the service omits requested ids", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(async () =>
      jsonResponse([{ QID: "Q42", similarity_score: 0.91 }])
    ) as unknown as typeof fetch;

    const scores = await scoreWikidataSimilarity({
      query: "science fiction",
      ids: ["Q42", "Q21"],
      fetchImpl,
    });

    expect(scores).toEqual([{ id: "Q42", similarityScore: 0.91 }]);
  });

  it("throws VectorThrottledError on 429 and reports the gate (no hidden retry)", async () => {
    const { scoreWikidataSimilarity, VectorThrottledError, backoffGate, VECTOR_HOST } =
      await load();
    const fetchImpl = vi.fn(async () =>
      errorResponse(429, { "Retry-After": "2" })
    ) as unknown as typeof fetch;

    await expect(
      scoreWikidataSimilarity({ query: "science fiction", ids: ["Q42"], fetchImpl })
    ).rejects.toBeInstanceOf(VectorThrottledError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(backoffGate.getState(VECTOR_HOST)).not.toBeNull();
  });

  it("a 200 whose rows all fail the parse gate surfaces VectorResponseShapeError, not a silent 0-match (E5)", async () => {
    const { scoreWikidataSimilarity, VectorResponseShapeError, VectorUnavailableError } =
      await load();
    // 200 OK, non-empty body, but every row is missing the id/score fields the
    // parser needs (e.g. the service renamed them) — parseRows drops them all.
    const fetchImpl = vi.fn(async () =>
      jsonResponse([{ item: "Q42", score: 0.9 }, { item: "Q7", score: 0.4 }])
    ) as unknown as typeof fetch;

    const error = await scoreWikidataSimilarity({
      query: "sci-fi",
      ids: ["Q42", "Q7"],
      fetchImpl,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(VectorResponseShapeError);
    // Subclasses VectorUnavailableError so the outage consumers still treat it so.
    expect(error).toBeInstanceOf(VectorUnavailableError);
  });

  it("a genuine empty-array 200 stays a zero-match (no parse-shape error)", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(async () => jsonResponse([])) as unknown as typeof fetch;

    const scores = await scoreWikidataSimilarity({
      query: "sci-fi",
      ids: ["Q42"],
      fetchImpl,
    });

    expect(scores).toEqual([]);
  });

  it("populates retryAfterMs from the Retry-After header", async () => {
    const { scoreWikidataSimilarity, VectorThrottledError } = await load();
    const fetchImpl = vi.fn(async () =>
      errorResponse(429, { "Retry-After": "2" })
    ) as unknown as typeof fetch;

    const error = await scoreWikidataSimilarity({
      query: "science fiction",
      ids: ["Q42"],
      fetchImpl,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(VectorThrottledError);
    expect((error as InstanceType<typeof VectorThrottledError>).retryAfterMs).toBe(2000);
  });

  it("a 429 mid-delta surfaces VectorThrottledError once; the retry re-fetches only the still-missing ids", async () => {
    const { scoreWikidataSimilarity, VectorThrottledError, backoffGate } = await load();

    // 60 zero-padded ids => two chunks after global sort: Q001..Q050, Q051..Q060.
    // With the global pacer, VECTOR_FETCH_CONCURRENCY is 1, so chunks run
    // sequentially: chunk Q001..Q050 first (succeeds + persists), then chunk
    // Q051..Q060 throttles — so the delta on retry is the still-missing Q051..Q060.
    const ids = Array.from({ length: 60 }, (_, i) => `Q${String(i + 1).padStart(3, "0")}`);
    const idNum = (qid: string) => Number(qid.slice(1));

    let throttleSecondChunk = true;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const qids = qidsFromUrl(input);
      // The second chunk (ids > 50) throttles on the first attempt only.
      if (throttleSecondChunk && qids.some((qid) => idNum(qid) > 50)) {
        return errorResponse(429, { "Retry-After": "2" });
      }
      return jsonResponse(qids.map((qid) => ({ QID: qid, similarity_score: 0.5 })));
    }) as unknown as typeof fetch;

    // Attempt 1: chunk Q001..Q050 succeeds + persists; chunk Q051..Q060 throttles.
    await expect(
      scoreWikidataSimilarity({ query: "sci-fi", ids, fetchImpl })
    ).rejects.toBeInstanceOf(VectorThrottledError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // The sink owns the re-run; clear the gate cooldown + let the service recover.
    backoffGate.clearBackoffGateForTest();
    throttleSecondChunk = false;

    const scores = await scoreWikidataSimilarity({ query: "sci-fi", ids, fetchImpl });

    // Retry issued exactly one more fetch, carrying ONLY the still-missing ids.
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const retriedQids = qidsFromUrl(vi.mocked(fetchImpl).mock.calls[2]![0]);
    expect(retriedQids.every((qid) => idNum(qid) > 50)).toBe(true);
    expect(retriedQids).toHaveLength(10);
    // All 60 scores resolve (cached Q001..Q050 + re-fetched Q051..Q060).
    expect(scores).toHaveLength(60);
  });

  it("retries once on 5xx then succeeds", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(503))
      .mockResolvedValueOnce(jsonResponse([{ QID: "Q42", similarity_score: 0.5 }])) as unknown as typeof fetch;

    const scores = await scoreWikidataSimilarity({
      query: "science fiction",
      ids: ["Q42"],
      timeoutMs: 5_000,
      fetchImpl,
    });

    expect(scores).toEqual([{ id: "Q42", similarityScore: 0.5 }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("throws VectorUnavailableError when 5xx twice", async () => {
    const { scoreWikidataSimilarity, VectorUnavailableError, backoffGate, VECTOR_HOST } =
      await load();
    const fetchImpl = vi.fn(async () => errorResponse(503)) as unknown as typeof fetch;

    await expect(
      scoreWikidataSimilarity({
        query: "science fiction",
        ids: ["Q42"],
        timeoutMs: 5_000,
        fetchImpl,
      })
    ).rejects.toBeInstanceOf(VectorUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(backoffGate.getState(VECTOR_HOST)).not.toBeNull();
  });

  it("outage park (E1): persistent 500s + a scope append issue NO fetch during cooldown", async () => {
    const { scoreWikidataSimilarity, VectorUnavailableError } = await load();
    const fetchImpl = vi.fn(async () => errorResponse(503)) as unknown as typeof fetch;

    // First probe: one fetch + one 5xx retry, then park (report cooldown + mark Q1).
    await expect(
      scoreWikidataSimilarity({ query: "outage", ids: ["Q1"], timeoutMs: 5_000, fetchImpl })
    ).rejects.toBeInstanceOf(VectorUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // Scope append (adds Q2) while the cooldown is still active must short-circuit to the
    // parked error with zero additional network requests, not re-hammer the dead host.
    await expect(
      scoreWikidataSimilarity({ query: "outage", ids: ["Q1", "Q2"], timeoutMs: 5_000, fetchImpl })
    ).rejects.toBeInstanceOf(VectorUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("escalates the cooldown on consecutive 5xx and resets it on a success (E1)", async () => {
    const { scoreWikidataSimilarity, backoffGate, VECTOR_HOST } = await load();
    const reportSpy = vi.spyOn(backoffGate, "report");
    const down = vi.fn(async () => errorResponse(503)) as unknown as typeof fetch;
    const up = (qid: string) =>
      vi.fn(async () => jsonResponse([{ QID: qid, similarity_score: 0.5 }])) as unknown as typeof fetch;

    // The cooldown is cleared between probes (as it would expire in a session) so
    // each next probe actually reaches the network and can escalate.
    // Failure 1 → base cooldown (2s).
    await scoreWikidataSimilarity({ query: "q", ids: ["Q1"], timeoutMs: 5_000, fetchImpl: down }).catch(
      () => {}
    );
    expect(reportSpy).toHaveBeenLastCalledWith(VECTOR_HOST, 2_000, "5xx");
    backoffGate.clearBackoffGateForTest();

    // Failure 2 → escalated cooldown (30s).
    await scoreWikidataSimilarity({ query: "q", ids: ["Q2"], timeoutMs: 5_000, fetchImpl: down }).catch(
      () => {}
    );
    expect(reportSpy).toHaveBeenLastCalledWith(VECTOR_HOST, 30_000, "5xx");
    backoffGate.clearBackoffGateForTest();

    // A single success resets the escalation ladder.
    await scoreWikidataSimilarity({ query: "q", ids: ["Q3"], fetchImpl: up("Q3") });
    backoffGate.clearBackoffGateForTest();

    // The next failure is back at the base cooldown, not the escalated step.
    await scoreWikidataSimilarity({ query: "q", ids: ["Q4"], timeoutMs: 5_000, fetchImpl: down }).catch(
      () => {}
    );
    expect(reportSpy).toHaveBeenLastCalledWith(VECTOR_HOST, 2_000, "5xx");
  });

  it("parks (no network) when the host is already in an active cooldown (E1)", async () => {
    const { scoreWikidataSimilarity, backoffGate, VECTOR_HOST, VectorUnavailableError } =
      await load();
    // A sibling sink already learned the host is down: cooldown is active.
    backoffGate.report(VECTOR_HOST, 10_000, "5xx");

    const fetchImpl = vi.fn(async () =>
      jsonResponse([{ QID: "Q42", similarity_score: 0.9 }])
    ) as unknown as typeof fetch;

    // The freshly-minted key short-circuits to the parked error WITHOUT probing.
    await expect(
      scoreWikidataSimilarity({ query: "science fiction", ids: ["Q42"], fetchImpl })
    ).rejects.toBeInstanceOf(VectorUnavailableError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("aborts requests after the configured timeout", async () => {
    const { scoreWikidataSimilarity } = await load();
    const fetchImpl = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        })
    ) as unknown as typeof fetch;

    await expect(
      scoreWikidataSimilarity({
        query: "science fiction",
        ids: ["Q42"],
        timeoutMs: 1,
        fetchImpl,
      })
    ).rejects.toThrow(/Aborted|abort/i);
  });

  describe("ensureEntityVectors", () => {
    it("fetches only vector-missing QIDs/PIDs; cached vectors skip the network", async () => {
      const { ensureEntityVectors, entityVectorStore } = await load();

      // Pre-seed Q42's vector so Q7 and P31 need a backfill fetch.
      const q42Key = entityVectorStore.vectorKey("wd-vectordb-0.2.1", "all", "Q42");
      await entityVectorStore.putVectors([[q42Key, new Float32Array([1, 0])]]);

      const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
        jsonResponse(
          qidsFromUrl(input).map((id) => ({
            ...(id.startsWith("P") ? { PID: id } : { QID: id }),
            similarity_score: 0.5,
            vector: [0, 1],
          }))
        )
      ) as unknown as typeof fetch;

      const vectors = await ensureEntityVectors({ ids: ["Q42", "Q7", "P31"], fetchImpl });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(qidsFromUrl(vi.mocked(fetchImpl).mock.calls[0]![0])).toEqual(["P31", "Q7"]);
      // Returns both the cached and the backfilled vector, keyed by raw id.
      expect(Array.from(vectors.get("Q42")!)).toEqual([1, 0]);
      expect(Array.from(vectors.get("Q7")!)).toEqual([0, 1]);
      expect(Array.from(vectors.get("P31")!)).toEqual([0, 1]);
      const propertyKey = entityVectorStore.vectorKey("wd-vectordb-0.2.1", "all", "P31");
      expect((await entityVectorStore.getVectors([propertyKey])).has(propertyKey)).toBe(true);
    });

    it("makes zero fetches when every id is already cached", async () => {
      const { ensureEntityVectors, entityVectorStore } = await load();
      const key = entityVectorStore.vectorKey("wd-vectordb-0.2.1", "all", "Q42");
      await entityVectorStore.putVectors([[key, new Float32Array([1, 0])]]);

      const fetchImpl = vi.fn(async () => jsonResponse([])) as unknown as typeof fetch;
      const vectors = await ensureEntityVectors({ ids: ["Q42"], fetchImpl });

      expect(fetchImpl).not.toHaveBeenCalled();
      expect(Array.from(vectors.get("Q42")!)).toEqual([1, 0]);
    });
  });
});
