import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SCENE_CHROME_STORAGE_KEY, useSceneChromeStore } from "./sceneChromeStore";

describe("useSceneChromeStore", () => {
  let backing: Map<string, string>;
  beforeEach(() => {
    backing = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    });
    useSceneChromeStore.setState({ filtersOpen: false, filtersOpenPhone: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("opens and folds the Filters", () => {
    useSceneChromeStore.getState().setFiltersOpen(true);
    expect(useSceneChromeStore.getState().filtersOpen).toBe(true);
    useSceneChromeStore.getState().setFiltersOpen(false);
    expect(useSceneChromeStore.getState().filtersOpen).toBe(false);
  });

  it("persists only the Filters' folds, desktop and phone, under semantra.sceneChrome", () => {
    useSceneChromeStore.getState().setFiltersOpen(true);
    expect(SCENE_CHROME_STORAGE_KEY).toBe("semantra.sceneChrome");
    const saved = JSON.parse(backing.get(SCENE_CHROME_STORAGE_KEY) ?? "null") as { state: Record<string, unknown> };
    expect(saved.state).toEqual({ filtersOpen: true, filtersOpenPhone: false });
  });

  // Final review F15: what comes back from storage.
  it("rehydrates the Filters' fold from storage", async () => {
    backing.set(SCENE_CHROME_STORAGE_KEY, JSON.stringify({ state: { filtersOpen: true }, version: 0 }));
    await useSceneChromeStore.persist.rehydrate();
    expect(useSceneChromeStore.getState().filtersOpen).toBe(true);
  });

  it("keeps the phone's fold apart from the desktop's, folded until chosen (ticket semantra/scene-ux/095)", async () => {
    backing.set(SCENE_CHROME_STORAGE_KEY, JSON.stringify({ state: { filtersOpen: true }, version: 0 }));
    await useSceneChromeStore.persist.rehydrate();
    expect(useSceneChromeStore.getState()).toMatchObject({ filtersOpen: true, filtersOpenPhone: false });
    useSceneChromeStore.getState().setFiltersOpenPhone(true);
    expect(useSceneChromeStore.getState()).toMatchObject({ filtersOpen: true, filtersOpenPhone: true });
  });

  // Ticket 073: the query bar went, and with it its fold. An earlier build's stored `consoleOpen` is ignored.
  it("ignores the query bar's stored fold from an earlier build", async () => {
    backing.set(SCENE_CHROME_STORAGE_KEY, JSON.stringify({ state: { consoleOpen: false, filtersOpen: true }, version: 0 }));
    await useSceneChromeStore.persist.rehydrate();
    expect(useSceneChromeStore.getState()).toMatchObject({ filtersOpen: true });
    expect("consoleOpen" in useSceneChromeStore.getState()).toBe(false);
  });

  it("reads a stored value that is not JSON, or has the wrong shape, as never chosen", async () => {
    backing.set(SCENE_CHROME_STORAGE_KEY, "{not json");
    await useSceneChromeStore.persist.rehydrate();
    expect(useSceneChromeStore.getState().filtersOpen).toBe(false);
    backing.set(SCENE_CHROME_STORAGE_KEY, JSON.stringify({ state: { filtersOpen: 1 }, version: 0 }));
    await useSceneChromeStore.persist.rehydrate();
    expect(useSceneChromeStore.getState().filtersOpen).toBe(false);
  });

  it("keeps the fold for this page when the browser refuses storage", async () => {
    const refuse = () => {
      throw new Error("SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    await expect(useSceneChromeStore.persist.rehydrate()).resolves.toBeUndefined();
    expect(() => useSceneChromeStore.getState().setFiltersOpen(true)).not.toThrow();
    expect(useSceneChromeStore.getState().filtersOpen).toBe(true);
    expect(() => useSceneChromeStore.persist.clearStorage()).not.toThrow();
  });
});
