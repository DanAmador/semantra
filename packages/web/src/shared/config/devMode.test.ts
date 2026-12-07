// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createDevModeStore, DevModeEffects, DEV_MODE_DEFAULT, DEV_MODE_STORAGE_KEY, devModeDefaultFor, useDevModeStore } from "./devMode";

const createLocalStorageMock = (): Storage => {
  const store = new Map<string, string>();

  return {
    get length() {
      return store.size;
    },
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
};

describe("devMode store", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createLocalStorageMock());
    localStorage.clear();
  });

  it("starts at DEV_MODE_DEFAULT, which is off under vitest so tests start as a public build does", () => {
    const store = createDevModeStore();

    expect(store.getState().devMode).toBe(DEV_MODE_DEFAULT);
    expect(DEV_MODE_DEFAULT).toBe(false);
  });

  it("a stored value wins over the default, either way", () => {
    localStorage.setItem(DEV_MODE_STORAGE_KEY, JSON.stringify({ state: { devMode: true }, version: 0 }));
    expect(createDevModeStore().getState().devMode).toBe(true);
    localStorage.setItem(DEV_MODE_STORAGE_KEY, JSON.stringify({ state: { devMode: false }, version: 0 }));
    expect(createDevModeStore().getState().devMode).toBe(false);
  });

  it("persists devMode through localStorage round-trip", () => {
    const firstStore = createDevModeStore();

    firstStore.getState().setDevMode(true);

    expect(localStorage.getItem(DEV_MODE_STORAGE_KEY)).toBe(
      JSON.stringify({ state: { devMode: true }, version: 0 })
    );

    const secondStore = createDevModeStore();

    expect(secondStore.getState().devMode).toBe(true);
  });

  it("setDevMode flips the flag", () => {
    const store = createDevModeStore();

    store.getState().setDevMode(true);
    expect(store.getState().devMode).toBe(true);

    store.getState().setDevMode(false);
    expect(store.getState().devMode).toBe(false);
  });

  it("keeps the perf overlay off by default and out of the persisted JSON", () => {
    const store = createDevModeStore();
    expect(store.getState().perfOverlayEnabled).toBe(false);

    store.getState().setDevMode(true);
    store.getState().setPerfOverlayEnabled(true);
    expect(store.getState().perfOverlayEnabled).toBe(true);

    const persisted = localStorage.getItem(DEV_MODE_STORAGE_KEY) ?? "";
    expect(persisted).not.toContain("perfOverlayEnabled");
    expect(JSON.parse(persisted).state).toEqual({ devMode: true });
    // A fresh store (a reload) starts with the overlay off.
    expect(createDevModeStore().getState().perfOverlayEnabled).toBe(false);
  });
});

describe("devModeDefaultFor (R29)", () => {
  it("reads on only in a development build that is not a test run", () => {
    expect(devModeDefaultFor({ DEV: true, MODE: "development" })).toBe(true);
    expect(devModeDefaultFor({ DEV: true, MODE: "test" })).toBe(false);
    expect(devModeDefaultFor({ DEV: false, MODE: "production" })).toBe(false);
    expect(devModeDefaultFor({ DEV: false, MODE: "development" })).toBe(false);
  });
});

describe("DevModeEffects", () => {
  afterEach(() => {
    cleanup();
    useDevModeStore.setState({ devMode: false, perfOverlayEnabled: false });
  });

  it("turns the perf overlay off when dev mode goes off", () => {
    useDevModeStore.setState({ devMode: true, perfOverlayEnabled: true });
    render(createElement(DevModeEffects));
    expect(useDevModeStore.getState().perfOverlayEnabled).toBe(true);

    act(() => useDevModeStore.getState().setDevMode(false));
    expect(useDevModeStore.getState().perfOverlayEnabled).toBe(false);
  });
});
