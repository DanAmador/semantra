// packages/obsidian-plugin/src/host/obsidianHost.ts
import type { VaultIndexSnapshot } from "@semantra/core";
import type { App, HoverParent, Plugin, WorkspaceLeaf } from "obsidian";

import { browserStorage } from "../../../web/src/shared/host/browserStorage";
import {
  createHostCommands,
  createHostValue,
  type HostCommands,
  type HostDrops,
  isHttpsAddress,
  type HostPort,
  type HostTheme,
  type HostValue,
} from "../../../web/src/shared/host/hostPort";
import { createVaultStorage } from "../../../web/src/shared/host/vaultStorage";

import { canReadDrag, dragSummary, draggableOf, dragSupport, itemsFromDraggable, itemsFromUriText } from "./dragItems";
import { readIndexSnapshot, type ObsidianRuntime } from "./indexSnapshot";
import { readLinkPassage } from "./linkPassage";
import { createNoteTexts } from "./noteTexts";
import { obsidianRequest } from "./obsidianRequest";

/**
 * Where a note opens in the main area without lying over the graph (spec R11, tickets 231 and
 * obsidian-launch 317): never in a tab group that holds Semantra, nor over the core Graph view. A
 * plain open takes the last note's leaf; a new tab (Cmd or Ctrl), or a graph there, gets a tab
 * beside it; with nothing but Semantra in the main area, a split beside it.
 */
const leafBesideScene = (app: App, viewType: string | undefined, newTab: boolean): WorkspaceLeaf => {
  const { workspace } = app;
  const scenes = viewType ? workspace.getLeavesOfType(viewType) : [];
  const covering = new Set(scenes.map((leaf) => leaf.parent));
  const recent = workspace.getMostRecentLeaf(workspace.rootSplit);
  let beside = recent && !covering.has(recent.parent) ? recent : null;
  if (!beside) {
    workspace.iterateRootLeaves((leaf) => {
      if (!beside && leaf.getRoot() === workspace.rootSplit && !covering.has(leaf.parent)) beside = leaf;
    });
  }
  if (!beside) {
    const scene = scenes.find((leaf) => leaf.getRoot() === workspace.rootSplit);
    return scene ? workspace.createLeafBySplit(scene, "vertical") : workspace.getLeaf("tab");
  }
  const kind = beside.view.getViewType();
  if (!newTab && kind !== "graph" && kind !== "localgraph") return beside;
  workspace.setActiveLeaf(beside, { focus: false });
  return workspace.getLeaf("tab");
};

/**
 * A file in the plugin's own folder, by plain name (ticket 022: Similar's Worker and its WASM, read
 * the first time Similar runs). Only a name with no folder in it is read, so nothing outside the
 * plugin's folder can be asked for.
 */
export const readPluginFile =
  (app: Pick<App, "vault">, pluginDir: string) =>
  async (name: string): Promise<ArrayBuffer> => {
    if (!/^[\w.-]+$/.test(name) || name.startsWith(".")) throw new Error(`"${name}" is not a file name.`);
    const path = `${pluginDir}/${name}`;
    if (!(await app.vault.adapter.exists(path))) throw new Error(`${path} is missing.`);
    return app.vault.adapter.readBinary(path);
  };

/** How long a burst of edits, renames and resolves waits before one re-read (ticket 003: debounced). */
export const SEND_DEBOUNCE_MS = 500;

export interface VaultRead {
  at: number;
  ms: number;
  reason: string;
  notes: number;
}

export interface ObsidianHost extends HostPort {
  commands: HostCommands;
  drops: HostDrops;
  activeNoteValue: HostValue<string | null> & { set(value: string | null): void };
  themeValue: HostValue<HostTheme> & { set(value: HostTheme): void };
  /** Read the index now (the view opening, a command). */
  refresh(reason?: string): void;
  dispose(): void;
  /** The last read: when, how long it took, and why (ticket 014 measures with it). */
  lastRead(): VaultRead | null;
  /** The view whose `hoverPopover` holds the page previews; null while no Semantra view is open. */
  setHoverParent(parent: HoverParent | null): void;
  /** Whether the open note is followed (the "Follow the open note" setting). Off clears it; on takes the open one. */
  setFollow(on: boolean): void;
  /** Tell the app the files Similar was missing are fetched (the person turned it on in settings, ticket 037). */
  emitAssetsReady(): void;
}

/**
 * Obsidian as Semantra's host (plugin spec §6 and §8). Reads Obsidian's index into a snapshot when
 * asked, and again, debounced, whenever Obsidian re-indexes, renames, deletes or creates a file, a Canvas file is
 * modified, or Obsidian finishes resolving links (R13: a first read taken before links were resolved heals itself).
 * Imports Obsidian's types only; the runtime comes in through `runtime`.
 */
export const createObsidianHost = (
  app: App,
  plugin: Pick<Plugin, "registerEvent">,
  runtime: ObsidianRuntime,
  options: {
    viewType?: string;
    hoverSource?: string;
    pluginDir?: string;
    /** The public edition's: asks, fetches and keeps Similar's files (ticket 037). Wins over `pluginDir`. */
    readAsset?: NonNullable<HostPort["readAsset"]>;
    /** The public edition's: the answer about Similar, and its settings (ticket 314). */
    similar?: NonNullable<HostPort["similar"]>;
    /** The public edition's: Similar turned off may be asked again (`HostPort.allowSimilar`). */
    allowSimilar?: () => void;
    /**
     * The vector index file shared with the CLI (tickets 026, 031), offered wherever `readAsset` is. The host exposes
     * it to the app and stops it with the host.
     */
    vectorIndex?: NonNullable<HostPort["vectorIndex"]> & { dispose?(): void };
    /** The properties whose links are `up` and `related` links (the settings), read at each vault read. */
    linkKeys?: () => { up: string[]; related: string[] };
    /** Opens Obsidian's settings on the plugin's tab. */
    openSettings?: () => void;
    /** Reads a vault file's text from the disk, by its vault path (ticket 308). Without it, Obsidian reads. */
    readDisk?: (path: string) => Promise<string>;
  } = {},
): ObsidianHost => {
  const shownKey = `${options.viewType ?? "semantra"}:shown`;
  const vault = createHostValue<VaultIndexSnapshot | null>(null);
  const activeNoteValue = createHostValue<string | null>(null);
  const themeValue = createHostValue<HostTheme>({ mode: "light" });
  const commands = createHostCommands();
  let timer: number | undefined;
  const readText = createNoteTexts(app.vault, options.readDisk ?? null);
  let reading = false;
  let again: string | null = null;
  let disposed = false;
  let last: VaultRead | null = null;
  let hoverParent: HoverParent | null = null;
  let following = true;
  const assetListeners = new Set<() => void>();
  const renameListeners = new Set<(from: string, to: string) => void>();

  const send = async (reason: string) => {
    if (disposed) return;
    if (reading) {
      again = reason;
      return;
    }
    reading = true;
    try {
      let why: string | null = reason;
      while (why && !disposed) {
        again = null;
        const started = performance.now();
        const snapshot = await readIndexSnapshot(app, runtime, readText);
        if (disposed) break;
        last = { at: Date.now(), ms: Math.round(performance.now() - started), reason: why, notes: snapshot.notes.length };
        console.debug("Semantra: vault read", last);
        const keys = options.linkKeys?.();
        vault.set(keys ? { ...snapshot, upKeys: keys.up, relatedKeys: keys.related } : snapshot);
        why = again;
      }
    } catch (error) {
      console.error("Semantra could not read the vault index.", error);
    } finally {
      reading = false;
    }
  };

  const schedule = (reason: string) => () => {
    if (disposed) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void send(reason), SEND_DEBOUNCE_MS);
  };

  plugin.registerEvent(app.metadataCache.on("changed", schedule("changed")));
  plugin.registerEvent(app.metadataCache.on("resolved", schedule("resolved")));
  plugin.registerEvent(app.vault.on("rename", schedule("rename")));
  plugin.registerEvent(app.vault.on("delete", schedule("delete")));
  // Obsidian's metadata cache does not index Canvas files, so their edits arrive as a vault `modify` only.
  const onModify = schedule("modify");
  plugin.registerEvent(
    app.vault.on("modify", (file) => {
      if ((file as { extension?: string }).extension === "canvas") onModify();
    }),
  );
  // `create` fires for every existing file while Obsidian loads: only listen once the layout is ready.
  app.workspace.onLayoutReady(() => plugin.registerEvent(app.vault.on("create", schedule("create"))));

  // Neither a rename nor a delete is a `file-open`: the open note's path would stay that of a file that is gone.
  plugin.registerEvent(
    app.vault.on("rename", (file, oldPath) => {
      if (disposed) return;
      for (const listener of [...renameListeners]) listener(oldPath, file.path);
      if (activeNoteValue.get() === oldPath) activeNoteValue.set(file.path);
    }),
  );
  plugin.registerEvent(
    app.vault.on("delete", (file) => {
      if (activeNoteValue.get() === file.path) activeNoteValue.set(null);
    }),
  );

  // Markdown notes only: an image or a PDF opened in the editor is no node of the Scene.
  const followActive = (file: { path: string; extension: string } | null) => {
    if (disposed || !following || !file || file.extension !== "md") return;
    activeNoteValue.set(file.path);
  };
  plugin.registerEvent(app.workspace.on("file-open", followActive));
  app.workspace.onLayoutReady(() => followActive(app.workspace.getActiveFile()));

  // The probe (plugin spec §10): which way drags can be read, said once in the console for the owner's check.
  const support = dragSupport(app);
  console.debug("Semantra: drag support", support);
  // Each drag's shape is said the first time the Scene sees it, as a summary with no paths (info, not
  // debug: the console shows debug lines only when asked).
  let loggedDraggable: unknown = undefined;
  let loggedTypes: string | null = null;
  const drops: HostDrops = {
    canRead: (event) => {
      const types = [...(event.dataTransfer?.types ?? [])];
      const draggable = draggableOf(app);
      if (draggable !== loggedDraggable || types.join() !== loggedTypes) {
        loggedDraggable = draggable;
        loggedTypes = types.join();
        console.debug("Semantra: drag", { support, ...dragSummary(draggable), types, effectAllowed: event.dataTransfer?.effectAllowed });
      }
      return canReadDrag(support, draggable, types);
    },
    read: (event) => {
      loggedDraggable = undefined;
      loggedTypes = null;
      const fromObsidian = support === "drag-manager" ? itemsFromDraggable(draggableOf(app)) : null;
      return (
        fromObsidian ??
        itemsFromUriText(
          event.dataTransfer?.getData("text/uri-list") || event.dataTransfer?.getData("text/plain") || "",
          app.vault.getName(),
          (path) => app.vault.getFileByPath(path)?.extension === "md",
        )
      );
    },
  };

  return {
    kind: "obsidian",
    vault,
    vaultName: app.vault.getName(),
    activeNote: activeNoteValue,
    activeNoteValue,
    recentNotes: () => (app.workspace.getLastOpenFiles?.() ?? []).filter((path) => app.vault.getFileByPath(path)?.extension === "md"),
    theme: themeValue,
    themeValue,
    commands,
    drops,
    onCommand: (...args) => commands.onCommand(...args),
    preferredLayout: "thin",
    request: obsidianRequest((param) => runtime.requestUrl(param)),
    // This vault's own Layouts and settings; what an older Semantra kept for all vaults is taken over once.
    storage: createVaultStorage(
      { load: (key) => app.loadLocalStorage(key) as unknown, save: (key, value) => app.saveLocalStorage(key, value) },
      browserStorage,
    ),
    ...(options.openSettings ? { openSettings: options.openSettings } : {}),
    // Obsidian's own store per vault and device: never synced, gone with the vault.
    viewMemory: {
      read: () => app.loadLocalStorage(shownKey) as unknown,
      write: (value) => app.saveLocalStorage(shownKey, value),
    },
    apple: runtime.apple,
    openNote: (path, event) => {
      // Only a file in the vault opens: openLinkText would make a new note of a folder named x.md or
      // of a note deleted since the last read.
      const file = app.vault.getFileByPath(path);
      if (!file) return;
      const paneType = runtime.isModEvent(event);
      // A split or a window of its own never lies over the graph.
      if (paneType === "split" || paneType === "window") {
        void app.workspace.openLinkText(path, "", paneType);
        return;
      }
      void leafBesideScene(app, options.viewType, Boolean(paneType)).openFile(file);
    },
    setFollow: (on) => {
      if (disposed) return;
      following = on;
      if (!on) activeNoteValue.set(null);
      else followActive(app.workspace.getActiveFile());
    },
    setHoverParent: (parent) => {
      hoverParent = parent;
    },
    hoverNote: (path, event, anchor) => {
      // Obsidian previews attach to a view's hoverPopover; with no view open there is nothing to attach to.
      // Like openNote, only a file in the vault: a hover never makes, opens or focuses anything.
      if (!hoverParent || !app.vault.getFileByPath(path)) return;
      try {
        app.workspace.trigger("hover-link", {
          event,
          source: options.hoverSource ?? "semantra",
          hoverParent,
          targetEl: anchor,
          linktext: path,
          sourcePath: "",
        });
      } catch (error) {
        console.warn("Semantra: a note preview failed.", error);
      }
    },
    onRename: (listener) => {
      renameListeners.add(listener);
      return () => {
        renameListeners.delete(listener);
      };
    },
    linkPassage: (source, target) => readLinkPassage(app, runtime, source, target),
    // https only (the app's callers hand it nothing else; any other address is refused, never opened).
    openExternal: (url) => {
      if (isHttpsAddress(url)) runtime.openUrl(url);
    },
    // No `onAuthReturn`: neither edition signs anyone in (ticket 292), so the app hears no sign-in returns.
    onAssetsReady: (listener) => {
      assetListeners.add(listener);
      return () => {
        assetListeners.delete(listener);
      };
    },
    emitAssetsReady: () => {
      for (const listener of [...assetListeners]) listener();
    },
    ...(options.readAsset
      ? { readAsset: options.readAsset }
      : options.pluginDir
        ? { readAsset: readPluginFile(app, options.pluginDir) }
        : {}),
    ...(options.allowSimilar ? { allowSimilar: options.allowSimilar } : {}),
    ...(options.vectorIndex ? { vectorIndex: options.vectorIndex } : {}),
    ...(options.similar ? { similar: options.similar } : {}),
    refresh: (reason = "open") => void send(reason),
    dispose: () => {
      disposed = true;
      window.clearTimeout(timer);
      // The poll and the marker's beats end with the host.
      options.vectorIndex?.dispose?.();
    },
    lastRead: () => last,
  };
};
