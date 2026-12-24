// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  Notice: vi.fn(),
  ItemView: class {},
  Modal: class {},
  PluginSettingTab: class {},
  Setting: class {},
  addIcon: vi.fn(),
}));

import { Notice } from "obsidian";

import { installSemantra } from "../src/host/plugin";

/** A plugin whose workspace records every way a view could be shown, and every layout-ready callback. */
const fakeObsidian = (saved: unknown) => {
  const shown: string[] = [];
  const ready: Array<() => void> = [];
  const leaf = { setViewState: vi.fn(async () => shown.push("setViewState")) };
  const workspace = {
    onLayoutReady: (callback: () => void) => void ready.push(callback),
    on: vi.fn(() => ({})),
    getLeaf: vi.fn(() => (shown.push("getLeaf"), leaf)),
    getLeavesOfType: vi.fn(() => []),
    getMostRecentLeaf: vi.fn(() => null),
    revealLeaf: vi.fn(async () => void shown.push("revealLeaf")),
    setActiveLeaf: vi.fn(() => void shown.push("setActiveLeaf")),
    getActiveFile: vi.fn(() => null),
    rootSplit: {},
  };
  const handlers = new Map<string, Array<() => void>>();
  const events = (prefix: string) => ({
    on: (name: string, callback: () => void) => {
      handlers.set(`${prefix}:${name}`, [...(handlers.get(`${prefix}:${name}`) ?? []), callback]);
      return {};
    },
  });
  const getMarkdownFiles = vi.fn(() => []);
  const notices: unknown[] = [];
  const registeredViews: string[] = [];
  const plugin = {
    manifest: { id: "semantra", version: "0.0.0", dir: ".obsidian/plugins/semantra" },
    app: {
      workspace,
      vault: { ...events("vault"), configDir: ".obsidian", adapter: {}, getFileByPath: () => null, getMarkdownFiles, getName: () => "vault" },
      metadataCache: { ...events("metadataCache"), resolvedLinks: {}, getFileCache: () => null, getFirstLinkpathDest: () => null },
      isDarkMode: () => false,
    },
    loadData: async () => saved,
    saveData: vi.fn(async () => undefined),
    register: vi.fn(),
    registerEvent: vi.fn(),
    registerHoverLinkSource: vi.fn(),
    registerView: (type: string) => void registeredViews.push(type),
    registerObsidianProtocolHandler: vi.fn(),
    addCommand: vi.fn(),
    addSettingTab: vi.fn(),
    addRibbonIcon: vi.fn(),
  };
  const emit = (key: string) => (handlers.get(key) ?? []).forEach((callback) => callback());
  return { plugin, shown, ready, notices, registeredViews, emit, getMarkdownFiles };
};

const runtime = {
  getAllTags: () => [],
  parseLinktext: (text: string) => ({ path: text, subpath: "" }),
  normalizePath: (path: string) => path,
  isModEvent: () => false,
  openUrl: () => undefined,
};

const install = (fake: ReturnType<typeof fakeObsidian>, edition: "local" | "public") =>
  installSemantra(fake.plugin as never, runtime as never, vi.fn() as never, { edition, similarPins: null });

describe("Semantra never opens itself (ticket 226)", () => {
  it.each(["local", "public"] as const)("%s: with default settings nothing is revealed at load or at layout ready", async (edition) => {
    const fake = fakeObsidian(null);
    const mount = vi.fn();
    await installSemantra(fake.plugin as never, runtime as never, mount as never, { edition, similarPins: null });
    fake.ready.forEach((callback) => callback());
    await Promise.resolve();
    expect(fake.shown).toEqual([]);
    expect(mount).not.toHaveBeenCalled();
    // The view is only registered; Obsidian builds it when a leaf of its type is shown (a restored background tab is deferred).
    expect(fake.registeredViews).toEqual(["semantra-view"]);
  });

  it("Obsidian finishing its index at start reads nothing until Semantra has been shown", async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeObsidian(null);
      await install(fake, "local");
      fake.ready.forEach((callback) => callback());
      fake.emit("metadataCache:resolved");
      fake.emit("vault:rename");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fake.getMarkdownFiles).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["local", "public"] as const)("%s: enabling it raises no notice and fetches nothing on its own", async (edition) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.mocked(Notice).mockClear();
    try {
      const fake = fakeObsidian(null);
      await install(fake, edition);
      fake.ready.forEach((callback) => callback());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(Notice).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens at layout ready only when the person turned 'open on startup' on", async () => {
    const fake = fakeObsidian({ openOnStartup: true });
    await install(fake, "local");
    fake.ready.forEach((callback) => callback());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.shown.length).toBeGreaterThan(0);
  });
});
