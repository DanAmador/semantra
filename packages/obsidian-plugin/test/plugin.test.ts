// packages/obsidian-plugin/test/plugin.test.ts
import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { indexPaths } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HostCommand } from "../../web/src/shared/host/hostPort";
import type { ObsidianRuntime } from "../src/host/indexSnapshot";
import { installSemantra, type SemantraInstall } from "../src/host/plugin";
import type { SemantraSettings } from "../src/host/settings";
import { PLACEHOLDER_COPY } from "../src/host/singleMount";
import { SemantraView, type MountApp } from "../src/host/view";

import { allEls, fakeEl, fakeLeaf, MAIN_DOCUMENT, notices, POPOUT_DOCUMENT, type FakeLeaf } from "./obsidianStub";

vi.mock("../src/host/themeProbe", async (importActual) => ({
  ...(await importActual<typeof import("../src/host/themeProbe")>()),
  readObsidianTheme: () => ({ mode: "dark" as const }),
}));
vi.stubGlobal("document", MAIN_DOCUMENT);

type Handler = (...args: never[]) => void;
interface Command {
  id: string;
  name: string;
  callback?: () => void;
  checkCallback?: (checking: boolean) => boolean;
}
interface File {
  path: string;
  extension?: string;
  children?: unknown;
}

const runtime: ObsidianRuntime = { getAllTags: () => [], parseLinktext: (link) => ({ path: link, subpath: "" }), isModEvent: () => false, normalizePath: (path) => path, openUrl: vi.fn() };
const flush = () => new Promise<void>((done) => setTimeout(done, 0));

/** An Obsidian that records what the plugin registers and can play it back: events, layout ready, leaves, unload. */
const fakeObsidian = (options: { basePath?: string | null; data?: unknown } = {}) => {
  const handlers: Record<string, Handler[]> = {};
  const on = (name: string) => (event: string, handler: Handler) => {
    (handlers[`${name}:${event}`] ??= []).push(handler);
    return { name, event };
  };
  const layoutReady: (() => void)[] = [];
  const cleanups: (() => void)[] = [];
  const registeredEvents: { name: string; event: string }[] = [];
  const commands = new Map<string, Command>();
  const views = new Map<string, (leaf: FakeLeaf) => SemantraView>();
  const leaves: (FakeLeaf & { type?: string })[] = [];
  const revealed: FakeLeaf[] = [];
  let activeFile: File | null = null;

  const workspace = {
    on: on("workspace"),
    onLayoutReady: (callback: () => void) => layoutReady.push(callback),
    getActiveFile: () => activeFile,
    rootSplit: {},
    getMostRecentLeaf: () => null,
    setActiveLeaf: vi.fn(),
    getLeavesOfType: (type: string) => leaves.filter((leaf) => leaf.type === type),
    getLeaf: vi.fn(() => {
      const leaf: FakeLeaf & { type?: string; setViewState?: unknown } = fakeLeaf();
      leaves.push(leaf);
      return Object.assign(leaf, {
        setViewState: async (state: { type: string }) => {
          leaf.type = state.type;
          const view = views.get(state.type)!(leaf);
          leaf.view = view;
          await view.onOpen();
        },
      });
    }),
    revealLeaf: vi.fn(async (leaf: FakeLeaf) => void revealed.push(leaf)),
    getActiveViewOfType: () => null,
    trigger: vi.fn(),
  };
  const app = {
    isDarkMode: () => true,
    vault: {
      configDir: ".obsidian",
      getName: () => "V",
      getMarkdownFiles: () => [{ path: "a.md", extension: "md", basename: "a", stat: { mtime: 1, size: 3 } }],
      getFiles: () => [{ path: "a.md", extension: "md", basename: "a", stat: { mtime: 1, size: 3 } }],
      adapter: { getBasePath: () => options.basePath, exists: async () => false },
      cachedRead: vi.fn(async () => "# A"),
      getFileByPath: (path: string) => (path === "a.md" ? { path, extension: "md" } : null),
      on: on("vault"),
    },
    metadataCache: { getFileCache: () => null, getFirstLinkpathDest: () => null, on: on("metadataCache"), resolvedLinks: {} },
    workspace,
  };
  const saved: unknown[] = [];
  const plugin = {
    app,
    manifest: { id: "semantra-local", version: "0.1.0", dir: ".obsidian/plugins/semantra-local" },
    loadData: vi.fn(async () => options.data ?? null),
    saveData: vi.fn(async (data: unknown) => void saved.push({ ...(data as object) })),
    register: (cleanup: () => void) => void cleanups.push(cleanup),
    registerEvent: (ref: { name: string; event: string }) => void registeredEvents.push(ref),
    registerHoverLinkSource: vi.fn(),
    registerView: (type: string, factory: (leaf: FakeLeaf) => SemantraView) => void views.set(type, factory),
    addCommand: (command: Command) => void commands.set(command.id, command),
    addSettingTab: vi.fn(),
    addRibbonIcon: vi.fn(),
    registerObsidianProtocolHandler: vi.fn(),
    /** What Obsidian does when the plugin is disabled. */
    unload: () => cleanups.splice(0).forEach((cleanup) => cleanup()),
  };
  /** A menu that remembers its items, so a test can click them. */
  const menu = () => {
    const items: { title: string; icon: string; click(): void }[] = [];
    return {
      items,
      addItem: (build: (item: unknown) => void) => {
        const entry = { title: "", icon: "", click: () => undefined as void };
        const item = { setTitle: (t: string) => ((entry.title = t), item), setIcon: (i: string) => ((entry.icon = i), item), onClick: (c: () => void) => ((entry.click = c), item) };
        build(item);
        items.push(entry);
      },
    };
  };
  return {
    plugin,
    app,
    workspace,
    commands,
    views,
    leaves,
    revealed,
    registeredEvents,
    layoutReady: () => layoutReady.splice(0).forEach((callback) => callback()),
    setActiveFile: (file: File | null) => void (activeFile = file),
    fire: (key: string, ...args: unknown[]) => (handlers[key] ?? []).forEach((handler) => (handler as (...a: unknown[]) => void)(...args)),
    handlerCount: (key: string) => (handlers[key] ?? []).length,
    menu,
    saved,
  };
};

const made: string[] = [];
const tempVault = async (): Promise<string> => {
  const dir = await fsp.mkdtemp(join(tmpdir(), "semantra-plugin-install-"));
  made.push(dir);
  return dir;
};
const exists = (path: string) => fsp.stat(path).then(() => true, () => false);

const PINS = { "worker.js": { url: "https://example.org/worker.js", sha256: "0".repeat(64), bytes: 10 } };

const setup = async (
  obsidian: ReturnType<typeof fakeObsidian>,
  options: Parameters<typeof installSemantra>[3] = { edition: "local" },
  mount: MountApp = vi.fn(() => ({ unmount: vi.fn() })),
): Promise<SemantraInstall & { heard: HostCommand[]; mount: MountApp }> => {
  const install = await installSemantra(obsidian.plugin as never, runtime, mount, options);
  const heard: HostCommand[] = [];
  install.host.onCommand((command) => heard.push(command));
  return { ...install, heard, mount };
};

beforeEach(() => {
  vi.stubGlobal("caches", {}); // node has no Cache API; the plugin passes the page's `caches` to its file store
  notices.length = 0;
  vi.spyOn(console, "debug").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(made.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
});

describe("installSemantra: what start-up registers, and what stopping removes", () => {
  it("registers the view, the commands, the ribbon icon, the settings tab, the hover source and the menus", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    expect(install.viewType).toBe("semantra-local-view");
    expect([...obsidian.views.keys()]).toEqual(["semantra-local-view"]);
    expect([...obsidian.commands.keys()].sort()).toEqual(["check-links", "group-by-meaning", "local-view", "open", "show-active-note", "show-vault"]);
    expect(obsidian.commands.get("open")!.name).toBe("Open Semantra");
    expect(obsidian.plugin.addRibbonIcon).toHaveBeenCalledWith("git-fork", "Open Semantra", expect.any(Function));
    expect(obsidian.plugin.addSettingTab).toHaveBeenCalledTimes(1);
    expect(obsidian.plugin.registerHoverLinkSource).toHaveBeenCalledWith("semantra-local", { display: "Semantra", defaultMod: true });
    // The menus and the theme go through registerEvent, so Obsidian removes them when the plugin is disabled.
    const registered = obsidian.registeredEvents.map((ref) => `${ref.name}:${ref.event}`);
    expect(registered).toEqual(expect.arrayContaining(["workspace:file-menu", "workspace:files-menu", "workspace:css-change", "workspace:file-open", "vault:rename"]));
  });

  it("the app's Settings opens Obsidian's settings on the plugin's own tab", async () => {
    const obsidian = fakeObsidian();
    const setting = { open: vi.fn(), openTabById: vi.fn() };
    Object.assign(obsidian.app, { setting });
    const install = await setup(obsidian);
    install.host.openSettings!();
    expect(setting.open).toHaveBeenCalledTimes(1);
    expect(setting.openTabById).toHaveBeenCalledWith("semantra-local");
  });

  it("the public edition adds the obsidian://semantra address and no Open in Semantra (ticket 292); the local edition adds neither", async () => {
    const local = fakeObsidian();
    await setup(local, { edition: "local" });
    expect(local.commands.has("open-in-semantra")).toBe(false);
    expect(local.plugin.registerObsidianProtocolHandler).not.toHaveBeenCalled();
    const store = fakeObsidian();
    await setup(store, { edition: "public" });
    expect(store.commands.has("open-in-semantra")).toBe(false);
    expect(store.plugin.registerObsidianProtocolHandler).toHaveBeenCalledWith("semantra", expect.any(Function));
  });

  it("unloading stops the host: no vault read follows a change, and an open-on-startup after it opens nothing", async () => {
    const obsidian = fakeObsidian({ data: { openOnStartup: true } });
    const install = await setup(obsidian);
    install.host.refresh();
    await vi.waitFor(() => expect(install.host.vault.get()).not.toBeNull());
    const reads = obsidian.app.vault.cachedRead.mock.calls.length;
    obsidian.plugin.unload();
    install.host.refresh();
    obsidian.layoutReady();
    await flush();
    expect(obsidian.app.vault.cachedRead.mock.calls.length).toBe(reads);
    expect(obsidian.leaves).toHaveLength(0);
  });

  it("opens Semantra at layout ready only when the setting says so", async () => {
    const off = fakeObsidian();
    await setup(off);
    off.layoutReady();
    await flush();
    expect(off.leaves).toHaveLength(0);
    const on = fakeObsidian({ data: { openOnStartup: true } });
    await setup(on);
    on.layoutReady();
    await vi.waitFor(() => expect(on.leaves).toHaveLength(1));
  });

  it("unreadable saved settings load the defaults, and the plugin still starts", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const obsidian = fakeObsidian();
    obsidian.plugin.loadData.mockRejectedValueOnce(new Error("damaged"));
    const install = await setup(obsidian);
    expect(install.settings).toEqual({ followActiveNote: true, openOnStartup: false, localViewDepth: 1, similar: "ask", upKeys: ["up"], relatedKeys: ["related"] } satisfies SemantraSettings);
    expect(error).toHaveBeenCalled();
  });
});

describe("opening Semantra mounts one view (F1)", () => {
  it("the command opens a tab with the app mounted, and opening it again shows that tab instead of mounting another", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    obsidian.commands.get("open")!.callback!();
    await vi.waitFor(() => expect(obsidian.leaves).toHaveLength(1));
    await flush();
    expect(install.mount).toHaveBeenCalledTimes(1);
    obsidian.commands.get("open")!.callback!();
    await flush();
    await install.reveal();
    expect(obsidian.leaves).toHaveLength(1);
    expect(install.mount).toHaveBeenCalledTimes(1);
    // Each later open reveals the same leaf.
    expect(obsidian.revealed.length).toBeGreaterThanOrEqual(3);
    expect(new Set(obsidian.revealed).size).toBe(1);
  });

  it("the ribbon icon opens it too", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    const [, , onClick] = obsidian.plugin.addRibbonIcon.mock.calls[0] as unknown as [string, string, () => void];
    onClick();
    await vi.waitFor(() => expect(install.mount).toHaveBeenCalledTimes(1));
  });

  it("a second view from a restored workspace shows a placeholder whose button reveals the first, and takes over when the first closes", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    await install.reveal();
    const first = obsidian.leaves[0]!;
    // Obsidian restores a second Semantra view of its own accord.
    const second = fakeLeaf();
    (second as FakeLeaf & { type?: string }).type = install.viewType;
    const secondView = obsidian.views.get(install.viewType)!(second);
    second.view = secondView;
    obsidian.leaves.push(second);
    await secondView.onOpen();
    expect(install.mount).toHaveBeenCalledTimes(1);
    expect(allEls(second.contentEl).map((el) => el.text)).toContain(PLACEHOLDER_COPY.elsewhere);
    obsidian.revealed.length = 0;
    allEls(second.contentEl).find((el) => el.tag === "button")!.click();
    await flush();
    expect(obsidian.revealed).toEqual([first]);
    // The first closes; opening Semantra again reveals the second, which now mounts.
    await (first.view as SemantraView).onClose();
    obsidian.leaves.splice(obsidian.leaves.indexOf(first), 1);
    await install.reveal();
    expect(obsidian.revealed.at(-1)).toBe(second);
    expect(install.mount).toHaveBeenCalledTimes(2);
  });

  it("a Semantra view living in a popout is not used: a new tab opens in the main window", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    const popout = fakeLeaf(POPOUT_DOCUMENT) as FakeLeaf & { type?: string };
    popout.type = install.viewType;
    popout.view = { containerEl: fakeEl(POPOUT_DOCUMENT) };
    obsidian.leaves.push(popout);
    await install.reveal();
    expect(obsidian.leaves).toHaveLength(2);
    expect(obsidian.revealed).not.toContain(popout);
    expect(install.mount).toHaveBeenCalledTimes(1);
  });
});

describe("node actions: the commands and the menus ask the Scene to show things", () => {
  it("Show the open note and Local view work only on a note, and a Local view reads its depth when it runs", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    const show = obsidian.commands.get("show-active-note")!;
    const local = obsidian.commands.get("local-view")!;
    for (const file of [null, { path: "x.png", extension: "png" }]) {
      obsidian.setActiveFile(file);
      expect(show.checkCallback!(true)).toBe(false);
      expect(local.checkCallback!(true)).toBe(false);
    }
    obsidian.setActiveFile({ path: "a.md", extension: "md" });
    expect(show.checkCallback!(true)).toBe(true);
    expect(install.heard).toEqual([]);
    expect(show.checkCallback!(false)).toBe(true);
    await vi.waitFor(() => expect(install.heard).toEqual([{ kind: "show-items", items: { notes: ["a.md"], folders: [] } }]));
    install.settings.localViewDepth = 2;
    expect(local.checkCallback!(false)).toBe(true);
    await vi.waitFor(() => expect(install.heard.at(-1)).toEqual({ kind: "local-view", path: "a.md", depth: 2 }));
  });

  it("Show the whole vault opens the pane and asks for the vault", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    obsidian.commands.get("show-vault")!.callback!();
    await vi.waitFor(() => expect(install.heard).toEqual([{ kind: "show-vault" }]));
    expect(install.mount).toHaveBeenCalledTimes(1);
  });

  it("Group notes by meaning opens the pane and asks to group the open vault (ticket auto-sinks/305)", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    const command = obsidian.commands.get("group-by-meaning")!;
    expect(command.name).toBe("Group notes by meaning");

    command.callback!();

    await vi.waitFor(() => expect(install.heard).toEqual([{ kind: "group-by-meaning" }]));
    expect(obsidian.revealed).toHaveLength(1);
  });

  it("a public build with no Similar has no Group notes by meaning", async () => {
    const obsidian = fakeObsidian();
    await setup(obsidian, { edition: "public" });
    expect(obsidian.commands.has("group-by-meaning")).toBe(false);
  });

  it("the file menu offers Show in Semantra for a note or a folder, the whole vault for the root, and nothing for other files", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    const click = (file: File) => {
      const menu = obsidian.menu();
      obsidian.fire("workspace:file-menu", menu, file);
      return menu.items;
    };
    expect(click({ path: "x.png", extension: "png" })).toEqual([]);
    const [note] = click({ path: "a.md", extension: "md" });
    expect(note).toMatchObject({ title: "Show in Semantra", icon: "git-fork" });
    note!.click();
    await vi.waitFor(() => expect(install.heard).toEqual([{ kind: "show-items", items: { notes: ["a.md"], folders: [] } }]));
    click({ path: "Projects", children: [] })[0]!.click();
    await vi.waitFor(() => expect(install.heard.at(-1)).toEqual({ kind: "show-items", items: { notes: [], folders: ["Projects"] } }));
    click({ path: "/", children: [] })[0]!.click();
    await vi.waitFor(() => expect(install.heard.at(-1)).toEqual({ kind: "show-vault" }));
  });

  it("the files menu shows every note and folder picked, and nothing when none is one", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    const menu = obsidian.menu();
    obsidian.fire("workspace:files-menu", menu, [{ path: "x.png", extension: "png" }]);
    expect(menu.items).toEqual([]);
    obsidian.fire("workspace:files-menu", menu, [{ path: "a.md", extension: "md" }, { path: "b.png", extension: "png" }, { path: "Dir", children: [] }]);
    expect(menu.items).toHaveLength(1);
    menu.items[0]!.click();
    await vi.waitFor(() => expect(install.heard).toEqual([{ kind: "show-items", items: { notes: ["a.md"], folders: ["Dir"] } }]));
  });

  it("Check links says to open Semantra first until the vault has been read", async () => {
    const obsidian = fakeObsidian();
    const install = await setup(obsidian);
    obsidian.commands.get("check-links")!.callback!();
    expect(notices).toEqual(["Open Semantra first, so the vault has been read."]);
    install.host.refresh();
    await vi.waitFor(() => expect(install.host.vault.get()).not.toBeNull());
    obsidian.commands.get("check-links")!.callback!();
    expect(notices).toHaveLength(2);
    expect(notices[1]).not.toContain("Open Semantra first");
  });

  it("a settings change is kept, and a failed save tells the person instead of throwing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const obsidian = fakeObsidian();
    await setup(obsidian);
    const save = obsidian.plugin.addSettingTab.mock.calls[0]![0] as { save: (next: Partial<SemantraSettings>) => Promise<void> };
    await save.save({ localViewDepth: 2 });
    expect(obsidian.saved).toEqual([expect.objectContaining({ localViewDepth: 2 })]);
    obsidian.plugin.saveData.mockRejectedValueOnce(new Error("disk full"));
    await save.save({ openOnStartup: true });
    expect(notices).toEqual(["Semantra could not save its settings."]);
  });
});

describe("the shared vector index file (tickets 026, 031, 037)", () => {
  /** Whether the install offers Similar's files and the index, and whether using the index made `.semantra/`. */
  const probe = async (options: Parameters<typeof installSemantra>[3], data?: unknown) => {
    const root = await tempVault();
    const obsidian = fakeObsidian({ basePath: root, data });
    const install = await setup(obsidian, options);
    const index = install.host.vectorIndex;
    if (index) {
      await index.claim();
      await index.save({});
      await index.read();
    }
    return { hasAsset: install.host.readAsset !== undefined, hasIndex: index !== undefined, made: await exists(join(root, ".semantra")), install, obsidian, root };
  };

  it("the local edition always has the index, and using it makes .semantra/ in the vault", async () => {
    expect(await probe({ edition: "local" })).toMatchObject({ hasAsset: true, hasIndex: true, made: true });
  });

  it("the public edition with no pins has no Similar and no index, so it never makes .semantra/", async () => {
    expect(await probe({ edition: "public", similarPins: null })).toMatchObject({ hasAsset: false, hasIndex: false, made: false });
    expect(await probe({ edition: "public" })).toMatchObject({ hasAsset: false, hasIndex: false, made: false });
  });

  it("the public edition built with pins has the index while the person has not said no, and makes .semantra/ when it is used", async () => {
    expect(await probe({ edition: "public", similarPins: PINS }, { similar: "on" })).toMatchObject({ hasAsset: true, hasIndex: true, made: true });
    expect(await probe({ edition: "public", similarPins: PINS })).toMatchObject({ hasAsset: true, hasIndex: true, made: true });
  });

  it("the public edition after a no never makes .semantra/, even when the app claims and saves", async () => {
    const { hasAsset, hasIndex, made, install } = await probe({ edition: "public", similarPins: PINS }, { similar: "off" });
    expect({ hasAsset, hasIndex, made }).toEqual({ hasAsset: true, hasIndex: true, made: false });
    expect(await install.host.vectorIndex!.read()).toEqual({ kind: "missing" });
  });

  it("the answer is read when the index is used: a no given after start-up stops it, and a yes starts it", async () => {
    const root = await tempVault();
    const obsidian = fakeObsidian({ basePath: root });
    const install = await setup(obsidian, { edition: "public", similarPins: PINS });
    install.settings.similar = "off";
    expect(await install.host.vectorIndex!.claim()).toEqual({ status: "busy", marker: null });
    expect(await exists(join(root, ".semantra"))).toBe(false);
    install.settings.similar = "on";
    expect(await install.host.vectorIndex!.claim()).toEqual({ status: "claimed" });
    expect(await exists(join(root, ".semantra"))).toBe(true);
    await install.host.vectorIndex!.release();
  });

  it("no index when Obsidian has no folder on disk for the vault", async () => {
    const obsidian = fakeObsidian({ basePath: null });
    const install = await setup(obsidian, { edition: "local" });
    expect(install.host.vectorIndex).toBeUndefined();
  });

  it("unloading releases the marker this plugin holds", async () => {
    const { obsidian, root } = await probe({ edition: "local" });
    const marker = indexPaths(root).marker;
    expect(await exists(marker)).toBe(true);
    obsidian.plugin.unload();
    await vi.waitFor(async () => expect(await exists(marker)).toBe(false));
  });
});
