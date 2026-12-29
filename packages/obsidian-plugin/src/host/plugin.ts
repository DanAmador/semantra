// packages/obsidian-plugin/src/host/plugin.ts
import { Notice, type Plugin } from "obsidian";

import type { HostItems } from "../../../web/src/shared/host/hostPort";

import { addSemantraIcon, SEMANTRA_ICON } from "./icon";
import { registerEdition } from "./edition";
import type { ObsidianRuntime } from "./indexSnapshot";
import { hasItems, itemsOf } from "./items";
import { linkCheckNotice, linkCompleteness } from "./linkCompleteness";
import { createObsidianHost, type ObsidianHost } from "./obsidianHost";
import { obsidianRequest } from "./obsidianRequest";
import { readSettings, type SemantraSettings } from "./settings";
import { openSettingTab, SemantraSettingTab } from "./settingsTab";
import type { SimilarPins } from "./similarFiles";
import { createPublicSimilar } from "./similarSetup";
import { createMountSlot } from "./singleMount";
import { readObsidianTheme, tryReadTheme } from "./themeProbe";
import { joinVaultPath, vaultIndexEnv } from "./vaultIndexEnv";
import { createVectorIndexFile, vaultRoot } from "./vectorIndexFile";
import { SemantraView, type MountApp } from "./view";

export interface SemantraInstall {
  host: ObsidianHost;
  viewType: string;
  /** The settings in force; the settings tab changes them in place. */
  settings: SemantraSettings;
  /** Show the one Semantra leaf, opening it in a new tab when there is none (R10). */
  reveal(): Promise<void>;
  /** Show in Semantra: open the pane, then ask the app to select and frame these items. */
  showItems(items: HostItems): Promise<void>;
}

/** A hook's work runs with no one to await it: a failure is logged, never an unhandled rejection. */
const fire = (work: Promise<unknown>): void => {
  work.catch((error) => console.error("Semantra could not finish that.", error));
};

/**
 * The app as the host sees it: Obsidian's vault and metadata-cache events reach the host only once
 * `awake()` is true (ticket 226). Obsidian fires `resolved` when it finishes indexing at every start, and
 * the host answers each event with a whole-vault read; until Semantra has been shown, no one would see
 * that read, and the first mount reads the vault anyway (`refresh("open")`).
 */
export const quietUntilShown = <T extends Pick<Plugin["app"], "vault" | "metadataCache">>(app: T, awake: () => boolean): T => {
  interface Events { on(name: string, callback: (...args: unknown[]) => unknown, ctx?: unknown): unknown }
  const gate = <S extends object>(source: S): S =>
    new Proxy(source, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (key === "on") {
          const on = (value as Events["on"]).bind(target);
          return (name: string, callback: (...args: unknown[]) => unknown, ctx?: unknown) =>
            on(name, (...args: unknown[]) => (awake() ? callback.apply(ctx, args) : undefined), ctx);
        }
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  const vault = gate(app.vault);
  const metadataCache = gate(app.metadataCache);
  return new Proxy(app, {
    get: (target, key) => (key === "vault" ? vault : key === "metadataCache" ? metadataCache : Reflect.get(target, key, target)),
  });
};

/** Saved settings; unreadable data (a damaged data.json) is no reason to lose the whole plugin. */
const loadSettings = async (plugin: Plugin): Promise<SemantraSettings> => {
  try {
    return readSettings(await plugin.loadData());
  } catch (error) {
    console.error("Semantra could not read its saved settings; using the defaults.", error);
    return readSettings(null);
  }
};

/**
 * Everything both shells share: the host, the view, and the command that opens it. The public
 * edition adds the `obsidian://semantra` address (`registerEdition`), and is local only (ticket 292).
 */
export const installSemantra = async (
  plugin: Plugin,
  runtime: ObsidianRuntime,
  mount: MountApp,
  options: {
    edition?: "local" | "public";
    /**
     * The public edition's Similar downloads, as this build pins them (ticket 037). With none, the
     * public plugin has no Similar at all; the local edition reads its files from its folder instead.
     */
    similarPins?: SimilarPins | null;
    /** The public edition's Similar Worker, bundled in main.js as text (ticket 294): read through the host, never downloaded. */
    similarWorker?: string | null;
  } = {},
): Promise<SemantraInstall> => {
  const settings = await loadSettings(plugin);
  const viewType = `${plugin.manifest.id}-view`;
  // The source id Obsidian's Page Preview settings list; Mod must be held to preview (defaultMod).
  plugin.registerHoverLinkSource(plugin.manifest.id, { display: "Semantra", defaultMod: true });
  // The plugin's folder, where the local edition keeps Similar's Worker (ticket 022).
  const pluginDir = plugin.manifest.dir ?? `${plugin.app.vault.configDir}/plugins/${plugin.manifest.id}`;
  // The public edition keeps no file in its folder: it asks once and then fetches them (ticket 037). The
  // settings it saves and the host it tells are made just below, so both are reached through these.
  let persist: (next: Partial<SemantraSettings>) => Promise<void> = async () => undefined;
  let fetched: () => void = () => undefined;
  const publicSimilar =
    options.edition === "public" && options.similarPins
      ? createPublicSimilar({ app: plugin.app, pins: options.similarPins, worker: options.similarWorker ?? null, request: obsidianRequest((param) => runtime.requestUrl(param)), settings, save: (next) => persist(next), onFetched: () => fetched() })
      : null;
  // The vector index file in the vault (`.semantra/`, tickets 026 and 031) is offered wherever Similar is: the local edition,
  // or the public one built with pins. In the public edition it is gated on the person's answer, so a "no" never makes
  // the folder, and "Remove the downloads" leaves the index (the CLI shares it).
  const hasSimilar = publicSimilar !== null || options.edition !== "public";
  const diskRoot = vaultRoot(plugin.app.vault.adapter);
  const vectorIndex = hasSimilar && diskRoot !== null
    ? createVectorIndexFile({
        // The vault's own root: every path is the vault's, through Obsidian's adapter.
        root: "",
        join: joinVaultPath,
        env: vaultIndexEnv(plugin.app.vault.adapter),
        // The manifest id first: the local and the store edition can both be enabled in one vault (one Obsidian process, one pid),
        // and the first word names the writer's temp files and tells their markers apart in the Similar notice.
        writer: `${plugin.manifest.id} ${plugin.manifest.version}`,
        ...(options.edition === "public" ? { enabled: () => settings.similar !== "off" } : {}),
      })
    : null;
  // Nothing is read or shown at load (ticket 226): the ribbon icon and the commands are the doors. A tab
  // restored behind another is a deferred view in Obsidian 1.7.2+ (minAppVersion 1.13.0), so its view is not
  // built, and the app not mounted, until the tab is shown; the host stays quiet until that first mount.
  let shown = false;
  const host = createObsidianHost(quietUntilShown(plugin.app, () => shown), plugin, runtime, {
    viewType,
    hoverSource: plugin.manifest.id,
    openSettings: () => openSettingTab(plugin.app, plugin.manifest.id),
    ...(diskRoot ? { readDisk: async (path) => new TextDecoder().decode(await runtime.readLocalFile(`${diskRoot}/${path}`)) } : {}),
    // A public build with no pins has no Similar: it must not look for files in its folder, which holds none.
    ...(publicSimilar
      ? {
          readAsset: publicSimilar.files.readAsset,
          // A "no" (or the settings' Off) stands until the person asks for Similar again: then it is
          // back to "ask", so nothing downloads without a yes.
          allowSimilar: () => {
            if (settings.similar !== "off") return;
            void persist({ similar: "ask" });
            host.emitAssetsReady();
          },
        }
      : options.edition === "public"
        ? {}
        : { pluginDir }),
    ...(vectorIndex ? { vectorIndex } : {}),
    ...(publicSimilar ? { similar: { mode: () => settings.similar, openSettings: () => openSettingTab(plugin.app, plugin.manifest.id) } } : {}),
    linkKeys: () => ({ up: settings.upKeys, related: settings.relatedKeys }),
  });
  fetched = () => host.emitAssetsReady();
  let unloaded = false;
  plugin.register(() => {
    unloaded = true;
    host.dispose();
  });
  host.setFollow(settings.followActiveNote);
  // Obsidian's theme (plugin spec §9): read now, so a view restored before layout ready opens in it,
  // again at layout ready, and on every css-change (light or dark, accent, theme, snippets, fonts).
  const readTheme = () => {
    const theme = tryReadTheme(() => readObsidianTheme(document, plugin.app.isDarkMode()));
    if (theme) host.themeValue.set(theme);
  };
  readTheme();
  plugin.app.workspace.onLayoutReady(readTheme);
  plugin.registerEvent(plugin.app.workspace.on("css-change", readTheme));
  // One live mount per plugin load (F1): a second Semantra view shows a placeholder that leads here.
  const slot = createMountSlot<SemantraView>();
  const mountShown: MountApp = (element, port) => {
    shown = true;
    return mount(element, port);
  };
  plugin.registerView(viewType, (leaf) => new SemantraView(leaf, viewType, host, mountShown, slot, () => fire(reveal())));

  // Show the view that holds the app; else a Semantra view in the main window (which mounts, now
  // that nothing holds the app); else a new leaf in the right sidebar (ticket 231), never in a popout.
  // Obsidian keeps a view where the person moves it, and the existing-view branches above find it there.
  const reveal = async () => {
    const { workspace } = plugin.app;
    const holder = slot.holder();
    if (holder) {
      await workspace.revealLeaf(holder.leaf);
      return;
    }
    const inMain = workspace.getLeavesOfType(viewType).find((leaf) => leaf.view.containerEl.ownerDocument === document);
    if (inMain) {
      await workspace.revealLeaf(inMain);
      if (inMain.view instanceof SemantraView) inMain.view.takeOver();
      return;
    }
    // A host without a right sidebar (or an older one that lacks getRightLeaf) falls back to a tab.
    let leaf = workspace.getRightLeaf?.(false) ?? null;
    if (!leaf) {
      const recent = workspace.getMostRecentLeaf(workspace.rootSplit);
      if (recent) workspace.setActiveLeaf(recent, { focus: false });
      leaf = workspace.getLeaf("tab");
    }
    await leaf.setViewState({ type: viewType, active: true });
    await workspace.revealLeaf(leaf);
  };

  plugin.addCommand({ id: "open", name: "Open", callback: () => fire(reveal()) });

  const save = async (next: Partial<SemantraSettings>) => {
    const keys = JSON.stringify([settings.upKeys, settings.relatedKeys]);
    Object.assign(settings, readSettings({ ...settings, ...next }));
    if (keys !== JSON.stringify([settings.upKeys, settings.relatedKeys])) host.refresh("settings");
    host.setFollow(settings.followActiveNote);
    try {
      await plugin.saveData(settings);
    } catch (error) {
      console.error("Semantra could not save its settings.", error);
      new Notice("Semantra could not save its settings.");
    }
  };
  persist = save;
  plugin.addSettingTab(new SemantraSettingTab(plugin.app, plugin, settings, save, host.storage, publicSimilar?.controls));

  addSemantraIcon();
  plugin.addRibbonIcon(SEMANTRA_ICON, "Open Semantra", () => fire(reveal()));
  const showItems = async (items: HostItems) => {
    await reveal();
    host.commands.emit({ kind: "show-items", items });
  };
  const showVault = async () => {
    await reveal();
    host.commands.emit({ kind: "show-vault" });
  };
  plugin.addCommand({
    id: "show-active-note",
    name: "Show the open note",
    checkCallback: (checking) => {
      const file = plugin.app.workspace.getActiveFile();
      if (!file || file.extension !== "md") return false;
      if (!checking) {
        // The depth is read when the command runs, so a change in settings applies at once.
        fire(reveal().then(() => host.commands.emit({ kind: "local-view", path: file.path, depth: settings.localViewDepth })));
      }
      return true;
    },
  });
  plugin.addCommand({ id: "show-vault", name: "Show the whole vault", callback: () => fire(showVault()) });
  // Grouping reads the notes' vectors, so a build with no Similar has no command for it.
  if (hasSimilar) {
    plugin.addCommand({
      id: "group-by-meaning",
      name: "Group notes by meaning",
      callback: () => fire(reveal().then(() => host.commands.emit({ kind: "group-by-meaning" }))),
    });
  }
  registerEdition(plugin, options.edition, {
    showNote: (path) => fire(showItems({ notes: [path], folders: [] })),
    isNote: (path) => plugin.app.vault.getFileByPath(path)?.extension === "md",
  });
  plugin.addCommand({
    id: "check-links",
    name: "Check links against Obsidian",
    callback: () => {
      const snapshot = host.vault.get();
      if (!snapshot) {
        new Notice("Open Semantra first, so the vault has been read.");
        return;
      }
      const check = linkCompleteness(plugin.app.metadataCache.resolvedLinks, snapshot);
      new Notice(linkCheckNotice(check));
      console.debug("Semantra: link check", { ...check, read: host.lastRead() });
    },
  });
  plugin.registerEvent(
    plugin.app.workspace.on("file-menu", (menu, file) => {
      const isRoot = file.path === "/";
      const items = itemsOf([file]);
      if (!isRoot && !hasItems(items)) return;
      menu.addItem((item) =>
        item.setTitle("Show in Semantra").setIcon(SEMANTRA_ICON).onClick(() => fire(isRoot ? showVault() : showItems(items))),
      );
    }),
  );
  plugin.registerEvent(
    plugin.app.workspace.on("files-menu", (menu, files) => {
      const items = itemsOf(files);
      if (!hasItems(items)) return;
      menu.addItem((item) => item.setTitle("Show in Semantra").setIcon(SEMANTRA_ICON).onClick(() => fire(showItems(items))));
    }),
  );
  plugin.app.workspace.onLayoutReady(() => {
    if (!unloaded && settings.openOnStartup) fire(reveal());
  });
  return { host, viewType, reveal, settings, showItems };
};
