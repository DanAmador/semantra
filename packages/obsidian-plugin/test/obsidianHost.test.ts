// packages/obsidian-plugin/test/obsidianHost.test.ts
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ObsidianRuntime } from "../src/host/indexSnapshot";
import { createObsidianHost, SEND_DEBOUNCE_MS } from "../src/host/obsidianHost";

type Handler = (...args: unknown[]) => void;
const fakeApp = () => {
  const handlers: Record<string, Handler[]> = {};
  const on = (name: string) => (event: string, handler: Handler) => {
    (handlers[`${name}:${event}`] ??= []).push(handler);
    return { name, event };
  };
  const layoutReady: (() => void)[] = [];
  const app = {
    vault: {
      getName: () => "V",
      getMarkdownFiles: () => [{ path: "a.md", extension: "md", basename: "a", stat: { mtime: 1, size: 3 } }],
      // What later tasks read too (Task 27: canvases, Task 28: bookmarks), so this fake keeps working.
      getFiles: () => [{ path: "a.md", extension: "md", basename: "a", stat: { mtime: 1, size: 3 } }],
      configDir: ".obsidian",
      adapter: { exists: async () => false, read: async () => "" },
      cachedRead: vi.fn(async () => "# A"),
      getFileByPath: (path: string) => ({ path }),
      on: on("vault"),
    },
    metadataCache: { getFileCache: () => null, getFirstLinkpathDest: () => null, on: on("metadataCache") },
    workspace: {
      on: on("workspace"),
      onLayoutReady: (callback: () => void) => layoutReady.push(callback),
      getActiveFile: () => null,
      openLinkText: vi.fn(async () => undefined),
      getMostRecentLeaf: vi.fn(),
      getLeaf: vi.fn(),
      rootSplit: {},
      getLeavesOfType: vi.fn((): unknown[] => []),
      iterateRootLeaves: vi.fn(),
      createLeafBySplit: vi.fn(),
      setActiveLeaf: vi.fn(),
      trigger: vi.fn(),
    },
  };
  const fire = (key: string, ...args: unknown[]) => (handlers[key] ?? []).forEach((handler) => handler(...args));
  return { app, fire, layoutReady };
};
const runtime: ObsidianRuntime = { getAllTags: () => [], parseLinktext: (link) => ({ path: link, subpath: "" }), isModEvent: () => false, normalizePath: (path) => path, openUrl: vi.fn(), requestUrl: vi.fn(), readLocalFile: vi.fn(() => Promise.reject(new Error("no disk"))) };

describe("createObsidianHost (plugin spec §8)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens only https addresses outside Obsidian, and hears no sign-in returns (ticket 292)", () => {
    const { app } = fakeApp();
    const openUrl = vi.fn();
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, { ...runtime, openUrl });
    host.openExternal!("file:///etc/passwd");
    host.openExternal!("http://example.org/");
    host.openExternal!("javascript:alert(1)");
    host.openExternal!("https://graph.drevolan.com/w/1");
    host.openExternal!("HTTPS://graph.drevolan.com/w/2");
    expect(openUrl.mock.calls).toEqual([["https://graph.drevolan.com/w/1"], ["HTTPS://graph.drevolan.com/w/2"]]);
    expect(host.onAuthReturn).toBeUndefined();
    host.dispose();
  });

  it("reads the vault when asked, then again, once, after a burst of changes", async () => {
    const { app, fire, layoutReady } = fakeApp();
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    expect(host.kind).toBe("obsidian");
    expect(host.preferredLayout).toBe("thin");
    expect(host.vault.get()).toBeNull();
    host.refresh();
    await vi.waitFor(() => expect(host.vault.get()?.notes).toHaveLength(1));
    const first = host.vault.get();
    layoutReady.forEach((callback) => callback());
    fire("metadataCache:changed");
    fire("vault:rename", { path: "b.md" }, "a.md");
    fire("metadataCache:resolved");
    expect(app.vault.cachedRead).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SEND_DEBOUNCE_MS);
    await vi.waitFor(() => expect(host.vault.get()).not.toBe(first));
    expect(app.vault.cachedRead).toHaveBeenCalledTimes(2);
    // One read for the burst, under the reason of the last event in it (the last schedule wins).
    expect(host.lastRead()?.reason).toBe("resolved");
    host.dispose();
  });

  it("reads again after a Canvas file is modified, and not after a note is (the metadata cache reports notes)", async () => {
    const { app, fire } = fakeApp();
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    host.refresh();
    await vi.waitFor(() => expect(host.vault.get()).not.toBeNull());
    expect(app.vault.cachedRead).toHaveBeenCalledTimes(1);
    fire("vault:modify", { path: "a.md", extension: "md" });
    await vi.advanceTimersByTimeAsync(SEND_DEBOUNCE_MS * 2);
    expect(app.vault.cachedRead).toHaveBeenCalledTimes(1);
    fire("vault:modify", { path: "board.canvas", extension: "canvas" });
    await vi.advanceTimersByTimeAsync(SEND_DEBOUNCE_MS);
    await vi.waitFor(() => expect(host.lastRead()?.reason).toBe("modify"));
    expect(app.vault.cachedRead).toHaveBeenCalledTimes(2);
    host.dispose();
  });

  it("follows the Markdown note open in the editor, and stops when following is off", () => {
    const { app, fire, layoutReady } = fakeApp();
    app.workspace.getActiveFile = () => ({ path: "a.md", extension: "md" }) as never;
    const registered: unknown[] = [];
    const host = createObsidianHost(app as never, { registerEvent: (ref) => registered.push(ref) }, runtime);
    // The file-open listener goes through plugin.registerEvent, so Obsidian removes it on unload.
    expect(registered).toContainEqual({ name: "workspace", event: "file-open" });
    layoutReady.forEach((callback) => callback());
    expect(host.activeNote.get()).toBe("a.md");
    fire("workspace:file-open", { path: "b.md", extension: "md" });
    fire("workspace:file-open", { path: "pic.png", extension: "png" });
    expect(host.activeNote.get()).toBe("b.md");
    host.setFollow(false);
    expect(host.activeNote.get()).toBeNull();
    fire("workspace:file-open", { path: "c.md", extension: "md" });
    expect(host.activeNote.get()).toBeNull();
    host.setFollow(true);
    expect(host.activeNote.get()).toBe("a.md");
    host.dispose();
  });

  it("keeps the open note's path through a rename, says the rename, and forgets a deleted note", () => {
    const { app, fire } = fakeApp();
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    const heard: string[][] = [];
    const stop = host.onRename!((from, to) => heard.push([from, to, host.activeNote.get()!]));
    fire("workspace:file-open", { path: "a.md", extension: "md" });
    fire("vault:rename", { path: "c.md" }, "b.md");
    expect(host.activeNote.get()).toBe("a.md");
    fire("vault:rename", { path: "z.md" }, "a.md");
    expect(host.activeNote.get()).toBe("z.md");
    // Said before the open note changes, so the app does not take it for another note.
    expect(heard).toEqual([["b.md", "c.md", "a.md"], ["a.md", "z.md", "a.md"]]);
    stop();
    fire("vault:delete", { path: "z.md" });
    expect(host.activeNote.get()).toBeNull();
    host.dispose();
  });

  it("follows nothing once disposed", () => {
    const { app, fire, layoutReady } = fakeApp();
    app.workspace.getActiveFile = () => ({ path: "a.md", extension: "md" }) as never;
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    host.dispose();
    fire("workspace:file-open", { path: "b.md", extension: "md" });
    layoutReady.forEach((callback) => callback());
    host.setFollow(true);
    expect(host.activeNote.get()).toBeNull();
  });

  it("stops reading once disposed", async () => {
    const { app, fire } = fakeApp();
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    host.dispose();
    fire("metadataCache:changed");
    await vi.advanceTimersByTimeAsync(SEND_DEBOUNCE_MS * 2);
    expect(app.vault.cachedRead).not.toHaveBeenCalled();
  });

  /** A workspace's leaves, each in the tab group `group`; the first is the most recent. */
  const workspaceWith = (...leaves: Array<[kind: string, group: string]>) => {
    const { app } = fakeApp();
    const made = leaves.map(([kind, group]) => ({
      parent: group,
      view: { getViewType: () => kind },
      getRoot: () => app.workspace.rootSplit,
      openFile: vi.fn(async () => undefined),
    }));
    const [tab, split] = [{ openFile: vi.fn(async () => undefined) }, { openFile: vi.fn(async () => undefined) }];
    app.workspace.getLeaf.mockReturnValue(tab);
    app.workspace.createLeafBySplit.mockReturnValue(split);
    app.workspace.getMostRecentLeaf.mockReturnValue(made[0]);
    app.workspace.getLeavesOfType.mockReturnValue(made.filter((leaf) => leaf.view.getViewType() === "semantra-local-view"));
    app.workspace.iterateRootLeaves.mockImplementation((each: (leaf: unknown) => void) => made.forEach(each));
    const open = (paneType: false | "tab" | "split" = false) => {
      const host = createObsidianHost(app as never, { registerEvent: () => undefined }, { ...runtime, isModEvent: () => paneType }, { viewType: "semantra-local-view" });
      host.openNote!("a.md", null);
      host.dispose();
    };
    return { app, made, tab, split, open };
  };

  it("on a plain click opens the note in the last note's leaf, never in Semantra's own (spec R11)", () => {
    const { made, tab, open } = workspaceWith(["markdown", "main"]);
    open();
    expect(made[0]!.openFile).toHaveBeenCalledWith({ path: "a.md" });
    expect(tab.openFile).not.toHaveBeenCalled();
  });

  it("on Cmd or Ctrl opens a new tab beside the last note, and leaves a split to Obsidian", () => {
    const { app, made, tab, open } = workspaceWith(["markdown", "main"]);
    open("tab");
    expect(app.workspace.setActiveLeaf).toHaveBeenCalledWith(made[0], { focus: false });
    expect(tab.openFile).toHaveBeenCalledWith({ path: "a.md" });
    open("split");
    expect(app.workspace.openLinkText).toHaveBeenCalledWith("a.md", "", "split");
  });

  it.each([false, "tab"] as const)("never opens in Semantra's tab group (new tab: %s): a leaf of another group, else a split", (paneType) => {
    const other = workspaceWith(["semantra-local-view", "main"], ["markdown", "main"], ["markdown", "side"]);
    other.open(paneType);
    expect(other.made[1]!.openFile).not.toHaveBeenCalled();
    if (paneType) expect(other.app.workspace.setActiveLeaf).toHaveBeenCalledWith(other.made[2], { focus: false });
    else expect(other.made[2]!.openFile).toHaveBeenCalledWith({ path: "a.md" });

    const alone = workspaceWith(["semantra-local-view", "main"], ["markdown", "main"]);
    alone.open(paneType);
    expect(alone.app.workspace.createLeafBySplit).toHaveBeenCalledWith(alone.made[0], "vertical");
    expect(alone.split.openFile).toHaveBeenCalledWith({ path: "a.md" });
  });

  it("does not replace the core Graph view", () => {
    const { made, tab, open } = workspaceWith(["graph", "main"]);
    open();
    expect(made[0]!.openFile).not.toHaveBeenCalled();
    expect(tab.openFile).toHaveBeenCalledWith({ path: "a.md" });
  });

  it("opens nothing for a path that is not a file in the vault, whatever the modifiers say (no new file is made)", () => {
    const { app } = fakeApp();
    app.vault.getFileByPath = () => null as never;
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, { ...runtime, isModEvent: () => "tab" }, { viewType: "semantra-local-view" });
    host.openNote!("folder.md", { metaKey: true } as MouseEvent);
    host.openNote!("gone.md", null);
    expect(app.workspace.openLinkText).not.toHaveBeenCalled();
    expect(app.workspace.getLeaf).not.toHaveBeenCalled();
    host.dispose();
  });

  it("previews a note through Obsidian's hover-link, only once a view can hold the popover", () => {
    const { app } = fakeApp();
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime, { hoverSource: "semantra-local" });
    const event = { clientX: 1 } as MouseEvent;
    const anchor = {} as HTMLElement;
    host.hoverNote!("a.md", event, anchor);
    expect(app.workspace.trigger).not.toHaveBeenCalled();
    const parent = { hoverPopover: null };
    host.setHoverParent(parent as never);
    host.hoverNote!("a.md", event, anchor);
    expect(app.workspace.trigger).toHaveBeenCalledWith("hover-link", {
      event, source: "semantra-local", hoverParent: parent, targetEl: anchor, linktext: "a.md", sourcePath: "",
    });
    host.setHoverParent(null);
    host.hoverNote!("a.md", event, anchor);
    expect(app.workspace.trigger).toHaveBeenCalledTimes(1);
    host.dispose();
  });

  it("previews nothing for a path that is not a file in the vault", () => {
    const { app } = fakeApp();
    app.vault.getFileByPath = () => null as never;
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    host.setHoverParent({ hoverPopover: null } as never);
    host.hoverNote!("gone.md", {} as MouseEvent, {} as HTMLElement);
    expect(app.workspace.trigger).not.toHaveBeenCalled();
    host.dispose();
  });

  it("probes once which way drags are read, says so, and reads a drag only that way (spec §10)", () => {
    const info = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const dragEvent = (data: Record<string, string>) =>
      ({ dataTransfer: { types: Object.keys(data), effectAllowed: "all", getData: (type: string) => data[type] ?? "" } }) as unknown as DragEvent;
    const link = { "text/uri-list": "obsidian://open?vault=V&file=n" };

    const withManager = fakeApp();
    const dragManager: { draggable: unknown } = { draggable: null };
    Object.assign(withManager.app, { dragManager });
    const host = createObsidianHost(withManager.app as never, { registerEvent: () => undefined }, runtime);
    expect(info).toHaveBeenCalledWith("Semantra: drag support", "drag-manager");
    // An outside link is not Obsidian's own drag: left alone.
    expect(host.drops?.canRead(dragEvent(link))).toBe(false);
    dragManager.draggable = { type: "folder", file: { path: "f", children: [] } };
    expect(host.drops?.canRead(dragEvent(link))).toBe(true);
    expect(host.drops?.read(dragEvent(link))).toEqual({ notes: [], folders: ["f"] });
    // The first sight of each drag is logged, as a summary: no file objects, no paths.
    const lines = info.mock.calls.filter(([line]) => line === "Semantra: drag").map(([, summary]) => summary);
    expect(lines).toEqual([
      { support: "drag-manager", type: null, notes: 0, folders: 0, types: ["text/uri-list"], effectAllowed: "all" },
      { support: "drag-manager", type: "folder", notes: 0, folders: 1, types: ["text/uri-list"], effectAllowed: "all" },
    ]);
    host.dispose();

    const without = fakeApp();
    // The link is resolved against the vault: "n" is the note n.md.
    without.app.vault.getFileByPath = (path: string) => (path === "n.md" ? { path, extension: "md" } : null) as never;
    const uriHost = createObsidianHost(without.app as never, { registerEvent: () => undefined }, runtime);
    expect(info).toHaveBeenCalledWith("Semantra: drag support", "uri-only");
    expect(uriHost.drops?.canRead(dragEvent(link))).toBe(true);
    expect(uriHost.drops?.read(dragEvent(link))).toEqual({ notes: ["n.md"], folders: [] });
    uriHost.dispose();
    info.mockRestore();
  });
  it("offers the shared vector index it was given, and ends it with the host (ticket 031)", () => {
    const { app } = fakeApp();
    const dispose = vi.fn();
    const vectorIndex = { dispose, read: vi.fn(), save: vi.fn(), watch: vi.fn(), claim: vi.fn(), beat: vi.fn(), release: vi.fn(), others: vi.fn() };
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime, { vectorIndex: vectorIndex as never });
    expect(host.vectorIndex).toBe(vectorIndex);
    host.dispose();
    expect(dispose).toHaveBeenCalledOnce();

    // A host built without one (a public build with no pins) offers none.
    expect(createObsidianHost(fakeApp().app as never, { registerEvent: () => undefined }, runtime).vectorIndex).toBeUndefined();
  });
  it("answers where one note links to another from the metadata cache and the cached text (ticket 148)", async () => {
    const { app } = fakeApp();
    const text = "---\nup: \"[[b]]\"\n---\nIntro.\n\nWe build on [[b|B]] here.\nAnd more.";
    const offset = text.indexOf("[[b|B]]");
    const position = (start: number, end: number) => ({ start: { line: 0, col: 0, offset: start }, end: { line: 0, col: 0, offset: end } });
    const caches: Record<string, unknown> = {
      "a.md": {
        frontmatterLinks: [{ key: "up", link: "b", original: "[[b]]" }],
        links: [
          { link: "c", original: "[[c]]", position: position(0, 1) },
          { link: "b", original: "[[b|B]]", position: position(offset, offset + 7) },
        ],
      },
      "d.md": { frontmatterLinks: [{ key: "related.1", link: "b", original: "[[b]]" }] },
    };
    app.vault.getFileByPath = ((path: string) => (caches[path] ? { path } : null)) as never;
    app.vault.cachedRead = vi.fn(async () => text);
    app.metadataCache.getFileCache = ((file: { path: string }) => caches[file.path] ?? null) as never;
    app.metadataCache.getFirstLinkpathDest = ((link: string) => ({ path: `${link}.md` })) as never;
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime);
    expect(await host.linkPassage!("a.md", "b.md")).toEqual({
      body: { lines: ["We build on [[b|B]] here.", "And more."], highlight: { line: 0, start: 12, end: 19 } },
      property: "up",
    });
    // A link in a property only: its key, and the note's text is never read.
    vi.mocked(app.vault.cachedRead).mockClear();
    expect(await host.linkPassage!("d.md", "b.md")).toEqual({ property: "related" });
    expect(app.vault.cachedRead).not.toHaveBeenCalled();
    // No link, or no such note: nothing.
    expect(await host.linkPassage!("a.md", "z.md")).toBeNull();
    expect(await host.linkPassage!("gone.md", "b.md")).toBeNull();
    host.dispose();
  });

  it("keeps the app's state in the vault's own store, never the shared one (store-review 340)", () => {
    const { app } = fakeApp();
    const kept = new Map<string, unknown>();
    const vaultApp = {
      ...app,
      loadLocalStorage: (key: string) => kept.get(key) ?? null,
      saveLocalStorage: (key: string, value: unknown) => void (value ? kept.set(key, value) : kept.delete(key)),
    };
    const shared = new Map([["semantra.layouts.v1", "old"]]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => shared.get(key) ?? null });
    const host = createObsidianHost(vaultApp as never, { registerEvent: () => undefined }, runtime);
    expect(host.storage.get("semantra.layouts.v1")).toBe("old");
    host.storage.set("semantra.layouts.v1", "mine");
    expect(kept.get("semantra.layouts.v1")).toBe("mine");
    expect(shared.get("semantra.layouts.v1")).toBe("old");
    expect(host.storage.keys()).toEqual(["semantra.layouts.v1"]);
    host.dispose();
    vi.unstubAllGlobals();
  });
});
