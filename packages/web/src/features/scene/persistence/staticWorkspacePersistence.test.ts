// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: true }));

const { serializeWorkspace, hydrateWorkspace } = vi.hoisted(() => ({
  serializeWorkspace: vi.fn(() => ({ version: 1, fake: "doc" })),
  hydrateWorkspace: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/entities/workspace/workspaceDoc", () => ({
  serializeWorkspace,
  hydrateWorkspace,
}));

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast }));

import {
  STATIC_WORKSPACE_BOOT_SENTINEL_KEY,
  STATIC_WORKSPACE_KEY,
  STATIC_WORKSPACE_QUARANTINE_KEY,
  markStaticWorkspaceHealthy,
  bootedFromShareLink,
  initStaticWorkspacePersistence,
  restoreStaticWorkspace,
  resetStaticWorkspaceAndReload,
  saveStaticWorkspaceNow,
  sceneStartFresh,
  startStaticWorkspaceAutosave,
} from "./staticWorkspacePersistence";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

describe("staticWorkspacePersistence", () => {
  afterEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("saves the serialized workspace doc under the semantra key", () => {
    saveStaticWorkspaceNow();
    expect(JSON.parse(localStorage.getItem(STATIC_WORKSPACE_KEY)!)).toEqual({
      version: 1,
      fake: "doc",
    });
  });

  it("hydrates from a stored doc on restore", async () => {
    localStorage.setItem(STATIC_WORKSPACE_KEY, JSON.stringify({ version: 1, fake: "doc" }));
    await restoreStaticWorkspace();
    expect(hydrateWorkspace).toHaveBeenCalledWith({ version: 1, fake: "doc" });
  });

  it("is a no-op restore when nothing is stored", async () => {
    await restoreStaticWorkspace();
    expect(hydrateWorkspace).not.toHaveBeenCalled();
  });

  it("quarantines a corrupt stored doc instead of silently wiping it", async () => {
    localStorage.setItem(STATIC_WORKSPACE_KEY, "{not json");

    // Boot must not throw…
    await expect(restoreStaticWorkspace()).resolves.toBeUndefined();

    // …the raw doc survives under the quarantine key (not deleted)…
    expect(localStorage.getItem(STATIC_WORKSPACE_QUARANTINE_KEY)).toBe("{not json");
    // …the live key is cleared so the next boot is clean…
    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBeNull();
    // …and the visitor gets one non-blocking notice.
    expect(toast).toHaveBeenCalled();
  });

  it("quarantines a doc that parses but fails to hydrate", async () => {
    hydrateWorkspace.mockRejectedValueOnce(new Error("shape drift"));
    localStorage.setItem(STATIC_WORKSPACE_KEY, JSON.stringify({ version: 1, bad: true }));

    await expect(restoreStaticWorkspace()).resolves.toBeUndefined();

    expect(localStorage.getItem(STATIC_WORKSPACE_QUARANTINE_KEY)).toBe(
      JSON.stringify({ version: 1, bad: true }),
    );
    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBeNull();
    expect(toast).toHaveBeenCalled();
  });

  it("arms a boot sentinel while hydrating and a healthy render clears it", async () => {
    const doc = JSON.stringify({ version: 1, fake: "doc" });
    localStorage.setItem(STATIC_WORKSPACE_KEY, doc);

    // The sentinel is set the moment hydration begins, so a render crash that
    // happens AFTER restore resolves leaves evidence for the next boot.
    hydrateWorkspace.mockImplementationOnce(async () => {
      expect(localStorage.getItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY)).toBe("1");
    });
    await restoreStaticWorkspace();
    expect(localStorage.getItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY)).toBe("1");

    // A healthy scene render clears it; the doc stays live (not quarantined).
    markStaticWorkspaceHealthy();
    expect(localStorage.getItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY)).toBeNull();
    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBe(doc);
  });

  it("skips autosave when serialization has sources but zero queries over a query-bearing stored doc (the wipe signature)", () => {
    const stored = JSON.stringify({
      version: 1,
      sources: [{ sourceId: "demo-wikidata" }],
      namedQueries: [{ id: "q1" }],
    });
    localStorage.setItem(STATIC_WORKSPACE_KEY, stored);
    serializeWorkspace.mockReturnValueOnce({
      version: 1,
      sources: [{ sourceId: "demo-wikidata" }],
      namedQueries: [],
    } as never);

    saveStaticWorkspaceNow();

    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBe(stored);
  });

  it("allows a zero-query save after explicit full teardown (sources cleared too)", () => {
    localStorage.setItem(
      STATIC_WORKSPACE_KEY,
      JSON.stringify({ version: 1, sources: [{ sourceId: "s" }], namedQueries: [{ id: "q1" }] }),
    );
    serializeWorkspace.mockReturnValueOnce({
      version: 1,
      sources: [],
      namedQueries: [],
    } as never);

    saveStaticWorkspaceNow();

    expect(JSON.parse(localStorage.getItem(STATIC_WORKSPACE_KEY)!)).toEqual({
      version: 1,
      sources: [],
      namedQueries: [],
    });
  });

  it("zero-query save proceeds when nothing is stored yet", () => {
    serializeWorkspace.mockReturnValueOnce({
      version: 1,
      sources: [{ sourceId: "s" }],
      namedQueries: [],
    } as never);

    saveStaticWorkspaceNow();

    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).not.toBeNull();
  });

  it("quarantine never clobbers a query-bearing parked doc with an emptier one", async () => {
    const goodParked = JSON.stringify({ version: 1, namedQueries: [{ id: "q1" }] });
    localStorage.setItem(STATIC_WORKSPACE_QUARANTINE_KEY, goodParked);
    // A later boot false-positives on an empty doc…
    const emptyDoc = JSON.stringify({ version: 1, sources: [], namedQueries: [] });
    localStorage.setItem(STATIC_WORKSPACE_KEY, emptyDoc);
    localStorage.setItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY, "1");

    await restoreStaticWorkspace();

    // …the query-bearing copy survives; the live key still clears.
    expect(localStorage.getItem(STATIC_WORKSPACE_QUARANTINE_KEY)).toBe(goodParked);
    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBeNull();
  });

  it("a richer incoming doc still replaces an emptier quarantined one", async () => {
    localStorage.setItem(
      STATIC_WORKSPACE_QUARANTINE_KEY,
      JSON.stringify({ version: 1, namedQueries: [] }),
    );
    const richDoc = JSON.stringify({ version: 1, namedQueries: [{ id: "q9" }] });
    localStorage.setItem(STATIC_WORKSPACE_KEY, richDoc);
    localStorage.setItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY, "1");

    await restoreStaticWorkspace();

    expect(localStorage.getItem(STATIC_WORKSPACE_QUARANTINE_KEY)).toBe(richDoc);
  });

  it("quarantines a valid-but-poisoned doc when the previous boot never went healthy (crash loop)", async () => {
    const doc = JSON.stringify({ version: 1, fake: "doc" });
    localStorage.setItem(STATIC_WORKSPACE_KEY, doc);
    // Sentinel left over from a prior boot that hydrated then crashed the render.
    localStorage.setItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY, "1");

    await expect(restoreStaticWorkspace()).resolves.toBeUndefined();

    // The doc that keeps crashing is quarantined, not re-hydrated…
    expect(hydrateWorkspace).not.toHaveBeenCalled();
    expect(localStorage.getItem(STATIC_WORKSPACE_QUARANTINE_KEY)).toBe(doc);
    expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBeNull();
    expect(localStorage.getItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY)).toBeNull();
    expect(toast).toHaveBeenCalled();
  });
});

describe("boot-time restore is share-link only", () => {
  it("treats a /shared/:slug boot as a share link", () => {
    expect(bootedFromShareLink("/shared/abc123")).toBe(true);
    expect(bootedFromShareLink("/semantic-graph/shared/abc123")).toBe(true);
  });

  it("treats the base scene as NOT a share link, so it always boots clean", () => {
    // Hydrating a stored doc over the demo bootstrap polluted the base scene: the
    // previous session's queries, sequences and stale path results landed on top of
    // what the bootstrap had just attached.
    expect(bootedFromShareLink("/scene")).toBe(false);
    expect(bootedFromShareLink("/semantic-graph/scene")).toBe(false);
    expect(bootedFromShareLink("/")).toBe(false);
    expect(bootedFromShareLink("/sources")).toBe(false);
  });

  it("does not mistake a route merely containing the word shared", () => {
    expect(bootedFromShareLink("/shared")).toBe(false);
    expect(bootedFromShareLink("/sharedthing")).toBe(false);
  });
});

// #178: a page can open without a Scene now (Settings). Its empty Workspace, no Datasets and no
// queries, must never overwrite the visitor's saved one, so the autosave waits for the Scene.
describe("autosave starts with the Scene, not at boot", () => {
  // Plugin spec R7: embedded, the browser storage is shared by every vault of an Obsidian install,
  // so the Scene is never saved there (and nothing is left ticking after the app unmounts). First
  // in this block: once the tab's autosave has started, later calls do nothing anyway.
  it("never autosaves an embedded Scene: no interval, no pagehide save, nothing written", () => {
    const undoHost = setHost({ ...browserHost, kind: "obsidian" });
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const listenSpy = vi.spyOn(window, "addEventListener");
    try {
      startStaticWorkspaceAutosave();
      expect(setIntervalSpy).not.toHaveBeenCalled();
      expect(listenSpy.mock.calls.filter(([type]) => String(type) === "pagehide")).toEqual([]);
      window.dispatchEvent(new Event("pagehide"));
      expect(localStorage.getItem(STATIC_WORKSPACE_KEY)).toBeNull();
      expect(serializeWorkspace).not.toHaveBeenCalled();
    } finally {
      for (const result of setIntervalSpy.mock.results) clearInterval(result.value as ReturnType<typeof setInterval>);
      window.removeEventListener("pagehide", saveStaticWorkspaceNow);
      setIntervalSpy.mockRestore();
      listenSpy.mockRestore();
      undoHost();
    }
  });

  it("starts no interval and no pagehide save at boot, and one of each once the Scene opens", async () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    const listenSpy = vi.spyOn(window, "addEventListener");
    try {
      await initStaticWorkspacePersistence();
      expect(setIntervalSpy).not.toHaveBeenCalled();
      expect(listenSpy).not.toHaveBeenCalledWith("pagehide", saveStaticWorkspaceNow);

      startStaticWorkspaceAutosave();
      startStaticWorkspaceAutosave();
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      expect(setIntervalSpy).toHaveBeenCalledWith(saveStaticWorkspaceNow, 5_000);
      const pagehideCalls = listenSpy.mock.calls.filter(([type]) => String(type) === "pagehide");
      expect(pagehideCalls).toEqual([["pagehide", saveStaticWorkspaceNow]]);
    } finally {
      for (const result of setIntervalSpy.mock.results) clearInterval(result.value as ReturnType<typeof setInterval>);
      window.removeEventListener("pagehide", saveStaticWorkspaceNow);
      setIntervalSpy.mockRestore();
      listenSpy.mockRestore();
    }
  });
});

// F2: "Start fresh" reloads the window; inside Obsidian that window is Obsidian's.
describe("Start fresh inside another app", () => {
  it("is offered in a tab and not when embedded", () => {
    expect(sceneStartFresh()).toBe(resetStaticWorkspaceAndReload);
    const undo = setHost({ ...browserHost, kind: "obsidian" });
    try {
      expect(sceneStartFresh()).toBeUndefined();
    } finally {
      undo();
    }
  });

  it("never reloads the window when embedded, even if called", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const undo = setHost({ ...browserHost, kind: "obsidian" });
    try {
      resetStaticWorkspaceAndReload();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      undo();
      vi.unstubAllGlobals();
    }
  });
});
