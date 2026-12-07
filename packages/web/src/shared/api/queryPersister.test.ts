import type { Query } from "@tanstack/react-query";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


/**
 * `shouldDehydrateQuery` is default-deny: SPARQL query kinds (`wikidata/expand`,
 * `wikidata/instance-labels`) must never survive a reload. Fake `Query` only
 * provides `queryKey` and `state.status`, the only fields it reads.
 */
const fakeQuery = (queryKey: readonly unknown[], status: "success" | "error" | "pending"): Query =>
  ({ queryKey, state: { status } }) as unknown as Query;

describe("shouldDehydrateQuery (U-R2 default-deny SPARQL allowlist)", () => {
  it("denies a successful sink-embeddings query (durability moved to embedding-scores store, EC3)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["sink-embeddings", "src-1", "sink-1", "cats", "0.500"], "success");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("allows a successful source/embeddings query (3rd element is the literal 'embeddings')", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["source", "src-1", "embeddings", "cats", 10], "success");
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("allows a successful wikidata/labels query", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "labels", "Q42,Q1"], "success");
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("allows a successful wikidata/search query", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "search", "adams"], "success");
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("allows a successful wikidata/summary query", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "summary", "Douglas Adams"], "success");
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("allows a successful wikidata/meta query", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "meta", "Q42"], "success");
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("denies a successful wikidata/expand query (SPARQL/WDQS, U-R2)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "expand", "Q42", 10, "out"], "success");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("denies a successful wikidata/instance-labels query (SPARQL/WDQS, U-R2)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "instance-labels", "Q42,Q1"], "success");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("denies a successful query with an unknown head (default-deny)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["ontology-packs", "user-1"], "success");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("denies an unknown source sub-key (only 'embeddings' is allow-listed under 'source')", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["source", "src-1", "documents"], "success");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  // Connector structural results for path + expand persist under this key shape.
  it("allows a persisted wikidata:path structural result (L4 carve-out)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(
      ["source", "src-1", "graph-query", "structural", { sourceEntityId: "Q42" }, "wikidata", "wikidata:path"],
      "success"
    );
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("allows a persisted wikidata:expand structural result (L4 carve-out)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(
      ["source", "src-1", "graph-query", "structural", { entityId: "Q42", limit: 80 }, "wikidata", "wikidata:expand"],
      "success"
    );
    expect(shouldDehydrateQuery(query)).toBe(true);
  });

  it("denies a structural result outside the path/expand carve-out (default-deny)", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(
      ["source", "src-1", "graph-query", "structural", { entityId: "Q42" }, "wikidata", "wikidata:seed"],
      "success"
    );
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("denies a hypothetical future connector structural source not on the carve-out", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(
      ["source", "src-1", "graph-query", "structural", {}, "some-connector", "some-connector:query"],
      "success"
    );
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("denies an allowed head whose status is 'error'", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["wikidata", "labels", "Q42"], "error");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });

  it("denies an allowed head whose status is 'pending'", async () => {
    const { shouldDehydrateQuery } = await import("./queryPersister");
    const query = fakeQuery(["sink-embeddings", "src-1", "sink-1", "cats", "0.500"], "pending");
    expect(shouldDehydrateQuery(query)).toBe(false);
  });
});

/** Same isolation strategy as `persistentCache.test.ts`: fresh module + fresh `IDBFactory` per test. */
describe("createIdbAsyncStorage (never-throw IDB adapter)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.doUnmock("idb-keyval");
  });

  it("setItem then getItem round-trips the stored value", async () => {
    const { createIdbAsyncStorage } = await import("./queryPersister");
    const storage = createIdbAsyncStorage();

    await storage.setItem("sg-query-cache", JSON.stringify({ hello: "world" }));
    const value = await storage.getItem("sg-query-cache");

    expect(value).toEqual(JSON.stringify({ hello: "world" }));
  });

  it("getItem on an empty store resolves null", async () => {
    const { createIdbAsyncStorage } = await import("./queryPersister");
    const storage = createIdbAsyncStorage();

    const value = await storage.getItem("missing-key");
    expect(value).toBeNull();
  });

  it("removeItem clears a previously set value", async () => {
    const { createIdbAsyncStorage } = await import("./queryPersister");
    const storage = createIdbAsyncStorage();

    await storage.setItem("sg-query-cache", "some-value");
    await storage.removeItem("sg-query-cache");
    const value = await storage.getItem("sg-query-cache");

    expect(value).toBeNull();
  });

  it("private mode (createStore throws) degrades getItem to null, no throw", async () => {
    vi.doMock("idb-keyval", () => ({
      createStore: () => {
        throw new Error("IndexedDB is not available in private browsing mode");
      },
      get: vi.fn(),
      set: vi.fn(),
      del: vi.fn(),
    }));

    const { createIdbAsyncStorage } = await import("./queryPersister");
    const storage = createIdbAsyncStorage();

    await expect(storage.getItem("any-key")).resolves.toBeNull();
  });

  it("private mode (createStore throws) degrades setItem/removeItem to a resolved no-op, no throw", async () => {
    vi.doMock("idb-keyval", () => ({
      createStore: () => {
        throw new Error("IndexedDB is not available in private browsing mode");
      },
      get: vi.fn(),
      set: vi.fn(),
      del: vi.fn(),
    }));

    const { createIdbAsyncStorage } = await import("./queryPersister");
    const storage = createIdbAsyncStorage();

    await expect(storage.setItem("any-key", "value")).resolves.toBeUndefined();
    await expect(storage.removeItem("any-key")).resolves.toBeUndefined();
  });

  it("no window/indexedDB at all degrades every method to a no-op, no throw", async () => {
    vi.stubGlobal("indexedDB", undefined);

    const { createIdbAsyncStorage } = await import("./queryPersister");
    const storage = createIdbAsyncStorage();

    await expect(storage.getItem("any-key")).resolves.toBeNull();
    await expect(storage.setItem("any-key", "value")).resolves.toBeUndefined();
    await expect(storage.removeItem("any-key")).resolves.toBeUndefined();
  });
});
