// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";


/**
 * Inside Obsidian every plugin shares one IndexedDB space and one localStorage: Semantra's databases carry
 * its name.
 */

/** Records every IndexedDB name opened or deleted. */
const spyFactory = () => {
  const opened: string[] = [];
  const deleted: string[] = [];
  const factory = new IDBFactory();
  const realOpen = factory.open.bind(factory);
  const realDelete = factory.deleteDatabase.bind(factory);
  factory.open = ((name: string, v?: number) => (opened.push(name), realOpen(name, v))) as typeof factory.open;
  factory.deleteDatabase = ((name: string) => (deleted.push(name), realDelete(name))) as typeof factory.deleteDatabase;
  return { factory, opened, deleted };
};

describe("Semantra's IndexedDB names", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the caches open only semantra-prefixed databases and delete the old unprefixed ones", async () => {
    const { factory, opened, deleted } = spyFactory();
    vi.stubGlobal("indexedDB", factory);
    vi.resetModules();
    const cache = await import("@/shared/api/persistentCache");
    await cache.putCached("entity-vectors", "k", 1);
    await new Promise((r) => setTimeout(r, 20));
    expect(opened.length).toBeGreaterThan(0);
    expect(opened.filter((n) => !n.startsWith("semantra"))).toEqual([]);
    expect(deleted).toEqual(
      expect.arrayContaining([
        "sg-cache-v1",
        "sg-cache-v2-embedding-scores",
        "sg-cache-v2-entity-vectors",
        "sg-cache-v2-wikidata-identity",
      ])
    );
  });

  it("the query persister opens semantra-query-cache-v1 and deletes sg-query-cache-v1", async () => {
    const { factory, opened, deleted } = spyFactory();
    vi.stubGlobal("indexedDB", factory);
    vi.resetModules();
    const { createIdbAsyncStorage } = await import("@/shared/api/queryPersister");
    const storage = createIdbAsyncStorage();
    await storage.setItem("k", "v");
    expect(opened.filter((n) => !n.startsWith("semantra"))).toEqual([]);
    expect(opened).toContain("semantra-query-cache-v1");
    expect(deleted).toContain("sg-query-cache-v1");
  });
});
