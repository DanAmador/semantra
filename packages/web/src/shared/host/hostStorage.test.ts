// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { browserHost } from "./browserHost";
import { browserStorage } from "./browserStorage";
import { setHost } from "./currentHost";
import type { HostPort } from "./hostPort";
import { savedState, websiteStorage } from "./hostStorage";
import { createVaultStorage, VAULT_KEYS_KEY } from "./vaultStorage";

import { giveAskConsent, hasAskConsent } from "@/features/query-planner/askConsent";
import { LAYOUT_STORAGE_KEY, useLayoutStore } from "@/features/scene/dock/layoutStore";
import { DEV_MODE_STORAGE_KEY, useDevModeStore } from "@/shared/config/devMode";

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

/** Obsidian 1.16's own `loadLocalStorage` and `saveLocalStorage`: the vault's id before the key, JSON, errors swallowed. */
const vaultStore = (appId: string) => ({
  load: (key: string): unknown => {
    try {
      const text = localStorage.getItem(`${appId}-${key}`);
      if (text) return JSON.parse(text);
    } catch {
      // As Obsidian does.
    }
    return null;
  },
  save: (key: string, value: unknown): void => {
    try {
      if (value) localStorage.setItem(`${appId}-${key}`, JSON.stringify(value));
      else localStorage.removeItem(`${appId}-${key}`);
    } catch {
      // As Obsidian does.
    }
  },
});

describe("each vault keeps its own state (store-review 340)", () => {
  const vaultHost = (appId: string): HostPort => ({
    ...browserHost,
    kind: "obsidian",
    storage: createVaultStorage(vaultStore(appId), browserStorage),
  });
  let undo: () => void = () => undefined;
  const open = (appId: string) => {
    undo();
    undo = setHost(vaultHost(appId));
  };
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    undo();
    undo = () => undefined;
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const oldLayouts = (active: string) =>
    JSON.stringify({ state: { active, kept: {}, sceneQueriesDue: [] }, version: useLayoutStore.persist.getOptions().version ?? 0 });

  it("two vaults keep different Layouts, and neither writes the shared store", () => {
    open("one");
    useLayoutStore.getState().choose("query");
    useDevModeStore.getState().setDevMode(true);
    open("two");
    // Nothing of the first vault is left in memory, or written under the second.
    expect(useLayoutStore.getState().active).toBeNull();
    expect(useDevModeStore.getState().devMode).toBe(false);
    useLayoutStore.getState().choose("inspect");
    open("one");
    expect(useLayoutStore.getState().active).toBe("query");
    expect(useDevModeStore.getState().devMode).toBe(true);
    open("two");
    expect(useLayoutStore.getState().active).toBe("inspect");
    // The shared store holds only what each vault wrote under its own id.
    expect(Object.keys(localStorage).filter((key) => key.startsWith("semantra."))).not.toContain(DEV_MODE_STORAGE_KEY);
    expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
  });

  it("each vault takes an old shared value over once, and the shared one stays as it was", () => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, oldLayouts("explore"));
    open("one");
    expect(useLayoutStore.getState().active).toBe("explore");
    useLayoutStore.getState().choose("query");
    const second = vaultHost("two").storage;
    expect(second.get(LAYOUT_STORAGE_KEY)).toBe(oldLayouts("explore"));
    // Removed in the vault stays removed: the old value does not come back.
    savedState.removeItem(LAYOUT_STORAGE_KEY);
    expect(savedState.getItem(LAYOUT_STORAGE_KEY)).toBeNull();
    expect(vaultHost("one").storage.get(LAYOUT_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe(oldLayouts("explore"));
  });

  it("what Ask sends is agreed to per vault", () => {
    open("one");
    giveAskConsent();
    expect(hasAskConsent()).toBe(true);
    open("two");
    expect(hasAskConsent()).toBe(false);
  });

  it("a value the vault already has wins over the shared one", () => {
    localStorage.setItem("semantra.x", "old");
    const { storage } = vaultHost("one");
    storage.set("semantra.x", "mine");
    expect(vaultHost("one").storage.get("semantra.x")).toBe("mine");
    expect(storage.keys()).toEqual(["semantra.x"]);
    storage.remove("semantra.x");
    expect(storage.keys()).toEqual([]);
  });

  it("a copy that did not land (a full store) is tried again at the next start", () => {
    localStorage.setItem("semantra.x", "old");
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(vaultHost("one").storage.get("semantra.x")).toBe("old");
    full.mockRestore();
    expect(vaultStore("one").load("semantra.x")).toBeNull();
    const { storage } = vaultHost("one");
    expect(storage.get("semantra.x")).toBe("old");
    expect(vaultStore("one").load("semantra.x")).toBe("old");
    expect(vaultStore("one").load(VAULT_KEYS_KEY)).toEqual(["semantra.x"]);
  });

  it("sign-in tokens stay the website's: they never go into a vault", () => {
    open("one");
    websiteStorage.setItem("semantra.token", "t");
    expect(localStorage.getItem("semantra.token")).toBe("t");
    expect(vaultStore("one").load("semantra.token")).toBeNull();
  });

  it("a storage that refuses keeps nothing and never throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(savedState.getItem("semantra.x")).toBeNull();
  });
});

/** The public repo's root: the store reviews all of it, website parts included. */
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");

/** Code that uses localStorage, not a sentence about it. */
const USES_LOCAL_STORAGE = /\blocalStorage\s*(\?\.|\.\w|\[|;)/;

describe("localStorage is used only where the store check's kept list says so", () => {
  const kept = (JSON.parse(readFileSync(join(repo, "scripts/obsidianCheck.kept.json"), "utf8")) as { rule: string; file: string; reason: string }[])
    .filter(({ rule }) => rule === "no-restricted-globals")
    .map(({ file }) => file);
  const uses = (file: string) => USES_LOCAL_STORAGE.test(readFileSync(join(repo, file), "utf8"));

  it("index.html's theme read, before any code loads, is the one place beside the browser's storage", () => {
    expect(uses("packages/web/index.html")).toBe(true);
    expect([...kept].sort()).toEqual(["packages/web/index.html", "packages/web/src/shared/host/browserStorage.ts"]);
  });

  it("no other page or source file uses it", { timeout: 60_000 }, () => {
    const files = ["core/src", "cli/src", "obsidian-plugin/src", "web/src", "web/public"].flatMap((folder) =>
      readdirSync(join(repo, "packages", folder), { recursive: true, encoding: "utf8" })
        .filter((file) => /\.(tsx?|html|js)$/.test(file) && !/\.test\.tsx?$/.test(file))
        .map((file) => `packages/${folder}/${file.split(sep).join("/")}`),
    );
    expect(files.length).toBeGreaterThan(100);
    expect(["packages/web/index.html", ...files].filter(uses).sort()).toEqual([...kept].sort());
  });
});
