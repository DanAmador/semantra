// packages/obsidian-e2e/browser/standIn.js
// A stand-in for Obsidian in a browser page: the parts of its API the plugin and its checks use, over a vault the server
// hands out. It loads the plugin's own built main.js and styles.css, so what runs here is the file that ships.
// What it cannot show is Obsidian's own behaviour: its Escape, its index, its page previews, its native menus.
import { allTags, linkFinder, parseLinktext, readNote } from "./vaultIndex.js";

// --- Obsidian's additions to the page's elements ---
// What broke, for the person looking and for a failed check: mostly a part of Obsidian that this page does not have yet.
const broke = [];
window.standInErrors = broke;
const report = (error) => {
  // Chrome says this whenever a size settles a frame late; it breaks nothing.
  if (String(error).startsWith("ResizeObserver loop")) return;
  broke.push(String(error?.stack ?? error));
  document.body.dataset.standInError = String(error?.message ?? error);
};
window.addEventListener("error", ({ error, message }) => report(error ?? message));
window.addEventListener("unhandledrejection", ({ reason }) => report(reason));

Object.assign(HTMLElement.prototype, {
  createEl(tag, { text, cls, attr } = {}) {
    const el = this.ownerDocument.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = Array.isArray(cls) ? cls.join(" ") : cls;
    for (const [name, value] of Object.entries(attr ?? {})) el.setAttribute(name, value);
    return this.appendChild(el);
  },
  createDiv(options) {
    return this.createEl("div", typeof options === "string" ? { cls: options } : options);
  },
  empty() {
    this.replaceChildren();
  },
  setCssStyles(styles) {
    Object.assign(this.style, styles);
  },
});

class Events {
  handlers = new Map();
  on(name, callback, ctx) {
    const handler = (...args) => callback.apply(ctx, args);
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
    return { off: () => this.handlers.set(name, this.handlers.get(name).filter((one) => one !== handler)) };
  }
  trigger(name, ...args) {
    for (const handler of this.handlers.get(name) ?? []) handler(...args);
  }
}

const [vaultFiles, manifest] = await Promise.all(["/vault.json", "/manifest.json"].map(async (path) => (await fetch(path)).json()));
const APP_ID = `stand-in-${vaultFiles.name}`;
const stored = (key) => JSON.parse(localStorage.getItem(`${APP_ID}-${key}`) ?? "null");
const store = (key, value) => (value === null || value === undefined ? localStorage.removeItem(`${APP_ID}-${key}`) : localStorage.setItem(`${APP_ID}-${key}`, JSON.stringify(value)));

// --- The vault and its index ---
const texts = new Map();
const files = new Map();
const root = { path: "/", name: vaultFiles.name, children: [] };
const folders = new Map([["", root]]);
const folderAt = (path) => {
  if (folders.has(path)) return folders.get(path);
  const parent = folderAt(path.split("/").slice(0, -1).join("/"));
  const folder = { path, name: path.split("/").at(-1), children: [], parent };
  parent.children.push(folder);
  folders.set(path, folder);
  return folder;
};
for (const { path, text, mtime, ctime } of vaultFiles.files) {
  const name = path.split("/").at(-1);
  const parent = folderAt(path.split("/").slice(0, -1).join("/"));
  const extension = name.split(".").at(-1);
  const file = { path, name, extension, basename: name.slice(0, -extension.length - 1), parent, stat: { mtime, ctime, size: new Blob([text]).size } };
  parent.children.push(file);
  files.set(path, file);
  texts.set(path, text);
}

const vault = Object.assign(new Events(), {
  configDir: ".obsidian",
  // No getBasePath: a page has no disk, so the plugin reads notes through the vault and keeps no index file.
  adapter: { exists: async (path) => texts.has(path), read: async (path) => texts.get(path) },
  getName: () => vaultFiles.name,
  getFiles: () => [...files.values()],
  getMarkdownFiles: () => [...files.values()].filter(({ extension }) => extension === "md"),
  getFileByPath: (path) => files.get(path) ?? null,
  cachedRead: async (file) => texts.get(file.path),
});

const caches = new Map(vault.getMarkdownFiles().map(({ path }) => [path, readNote(texts.get(path))]));
const find = linkFinder([...files.keys()]);
const metadataCache = Object.assign(new Events(), {
  getFileCache: (file) => caches.get(file.path) ?? null,
  getFirstLinkpathDest: (linkpath, source) => files.get(find(linkpath, source)) ?? null,
  resolvedLinks: {},
});
for (const [path, cache] of caches) {
  const counts = (metadataCache.resolvedLinks[path] = {});
  for (const { link } of [...cache.links, ...cache.embeds, ...(cache.frontmatterLinks ?? [])]) {
    const target = find(parseLinktext(link).path, path);
    if (target) counts[target] = (counts[target] ?? 0) + 1;
  }
}

// --- Panes: a split holds tab groups, a group holds leaves and shows one ---
document.body.createDiv({ cls: "stand-in workspace" });
const frame = document.querySelector(".stand-in");
const ribbon = frame.createDiv({ cls: "stand-in-ribbon" });

class Split {
  children = [];
  constructor(cls, side) {
    this.side = side;
    this.containerEl = frame.createDiv({ cls: `workspace-split ${cls}` });
    if (side) this.collapse();
  }
  setSize(px) {
    this.containerEl.style.width = `${px}px`;
  }
  collapse() {
    this.containerEl.classList.add("is-collapsed");
  }
  expand() {
    this.containerEl.classList.remove("is-collapsed");
  }
  group(after) {
    const tabs = { parent: this, children: [], shown: null, containerEl: document.createElement("div") };
    tabs.containerEl.className = "workspace-tabs";
    tabs.bar = tabs.containerEl.createDiv({ cls: "stand-in-tabs" });
    if (after) after.containerEl.after(tabs.containerEl);
    else this.containerEl.append(tabs.containerEl);
    this.children.splice(after ? this.children.indexOf(after) + 1 : this.children.length, 0, tabs);
    return tabs;
  }
}

class ItemView {
  undo = [];
  constructor(leaf) {
    this.leaf = leaf;
    this.app = app;
    this.containerEl = document.createElement("div");
    this.containerEl.className = "workspace-leaf-content";
    this.contentEl = this.containerEl.createDiv({ cls: "view-content" });
  }
  async onOpen() {}
  async onClose() {}
  register(undo) {
    this.undo.push(undo);
  }
  registerDomEvent(target, name, run, options) {
    target.addEventListener(name, run, options);
    this.register(() => target.removeEventListener(name, run, options));
  }
  /** What the leaf calls when it lets the view go: the view's own goodbye, then what it registered. */
  async unload() {
    await this.onClose();
    for (const undo of this.undo.splice(0)) undo();
  }
}

class NoteView extends ItemView {
  file = null;
  getViewType = () => "markdown";
  getDisplayText = () => this.file?.basename ?? "New tab";
  show(file) {
    this.file = file;
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: "stand-in-note", text: texts.get(file.path) });
  }
}

/** Icons a plugin adds, by name. Obsidian's own set is not here: a button that asks for one shows its words. */
const icons = new Map();
const addIcon = (name, content) => void icons.set(name, content);
const drawIcon = (el, name) => {
  if (!icons.has(name)) return;
  el.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 100 100" width="16" height="16">${icons.get(name)}</svg>`);
  el.firstElementChild.classList.add("svg-icon", name);
};

const drawTabs = (group) => {
  group.bar.empty();
  for (const leaf of group.children) {
    leaf.containerEl.hidden = leaf !== group.shown;
    const tab = group.bar.createEl("button", { text: leaf.view.getDisplayText(), cls: `workspace-tab-header${leaf === group.shown ? " is-active" : ""}`, attr: { "data-type": leaf.view.getViewType() } });
    drawIcon(tab, leaf.view.getIcon?.());
    tab.addEventListener("click", () => workspace.setActiveLeaf(leaf));
    tab.addEventListener("auxclick", () => leaf.detach());
  }
};

/** Paths of the notes opened last, newest first. */
let lastOpen = [];
class Leaf {
  usedAt = 0;
  constructor(group) {
    this.parent = group;
    this.containerEl = group.containerEl.createDiv({ cls: "workspace-leaf" });
    this.containerEl.addEventListener("pointerdown", () => workspace.setActiveLeaf(this), true);
    group.children.push(this);
    this.place(new NoteView(this));
    group.shown = this;
    drawTabs(group);
  }
  place(view) {
    this.view = view;
    view.containerEl.dataset.type = view.getViewType();
    this.containerEl.replaceChildren(view.containerEl);
  }
  getRoot() {
    return this.parent.parent;
  }
  async setViewState({ type, state, active }) {
    await this.view.unload();
    this.place(type === "markdown" ? new NoteView(this) : views.get(type)(this));
    if (state?.file && files.has(state.file)) this.view.show(files.get(state.file));
    drawTabs(this.parent);
    await this.view.onOpen();
    if (active) workspace.setActiveLeaf(this);
  }
  async openFile(file) {
    if (this.view.getViewType() !== "markdown") await this.setViewState({ type: "markdown" });
    this.view.show(file);
    lastOpen = [file.path, ...lastOpen.filter((path) => path !== file.path)].slice(0, 10);
    drawTabs(this.parent);
    workspace.setActiveLeaf(this);
    workspace.trigger("file-open", file);
  }
  detach() {
    const group = this.parent;
    void this.view.unload();
    this.containerEl.remove();
    group.children.splice(group.children.indexOf(this), 1);
    if (group.shown === this) group.shown = group.children.at(-1) ?? null;
    if (workspace.activeLeaf === this) workspace.activeLeaf = null;
    if (group.children.length === 0 && group.parent.children.length > 1) {
      group.containerEl.remove();
      group.parent.children.splice(group.parent.children.indexOf(group), 1);
    } else drawTabs(group);
  }
}

const views = new Map();
let clock = 0;
const ready = [];
const workspace = Object.assign(new Events(), {
  layoutReady: false,
  activeLeaf: null,
  leftSplit: new Split("mod-horizontal mod-left-split", true),
  rootSplit: new Split("mod-vertical mod-root", false),
  rightSplit: new Split("mod-horizontal mod-right-split", true),
  onLayoutReady: (callback) => void (workspace.layoutReady ? callback() : ready.push(callback)),
  leaves: () => [workspace.leftSplit, workspace.rootSplit, workspace.rightSplit].flatMap(({ children }) => children.flatMap((group) => group.children)),
  getLeavesOfType: (type) => workspace.leaves().filter(({ view }) => view.getViewType() === type),
  iterateRootLeaves: (visit) => workspace.rootSplit.children.flatMap((group) => group.children).forEach(visit),
  detachLeavesOfType: (type) => workspace.getLeavesOfType(type).forEach((leaf) => leaf.detach()),
  getMostRecentLeaf: (split = workspace.rootSplit) =>
    workspace.leaves().filter((leaf) => leaf.getRoot() === split).sort((a, b) => b.usedAt - a.usedAt)[0] ?? null,
  setActiveLeaf: (leaf) => {
    workspace.activeLeaf = leaf;
    leaf.usedAt = clock += 1;
    if (leaf.parent.shown === leaf) return;
    leaf.parent.shown = leaf;
    drawTabs(leaf.parent);
  },
  revealLeaf: async (leaf) => {
    leaf.getRoot().expand();
    workspace.setActiveLeaf(leaf);
  },
  getLeaf: (kind = false) => {
    const recent = workspace.getMostRecentLeaf();
    return kind === false && recent ? recent : new Leaf(recent?.parent ?? workspace.rootSplit.children[0]);
  },
  getRightLeaf: () => new Leaf(workspace.rightSplit.children[0]),
  createLeafBySplit: (leaf) => new Leaf(leaf.getRoot().group(leaf.parent)),
  openLinkText: async (path, _source, kind) => {
    const beside = kind === "split" || kind === "window" ? workspace.createLeafBySplit(workspace.getMostRecentLeaf()) : workspace.getLeaf(kind);
    await beside.openFile(files.get(path));
  },
  getLastOpenFiles: () => [...lastOpen],
  getActiveFile: () => {
    const notes = workspace.getLeavesOfType("markdown").filter(({ view }) => view.file);
    return notes.sort((a, b) => b.usedAt - a.usedAt)[0]?.view.file ?? null;
  },
  saveLayout: async () => {
    const { leftSplit, rootSplit, rightSplit } = workspace;
    const saved = [leftSplit, rootSplit, rightSplit].map((split) => ({
      closed: split.containerEl.classList.contains("is-collapsed"),
      width: split.containerEl.style.width,
      groups: split.children.map((group) => group.children.map(({ view }) => ({ type: view.getViewType(), file: view.file?.path }))),
    }));
    store("layout", saved);
  },
});

const restoreLayout = async () => {
  const splits = [workspace.leftSplit, workspace.rootSplit, workspace.rightSplit];
  const saved = stored("layout") ?? [{ closed: false, width: "220px", groups: [[{ type: "file-explorer" }]] }, { groups: [[]] }, { closed: true, width: "300px", groups: [[]] }];
  for (const [at, { closed, width, groups }] of saved.entries()) {
    const split = splits[at];
    if (split.side) split.containerEl.style.width = width;
    if (!closed) split.expand();
    for (const leaves of groups) {
      const group = split.group();
      for (const { type, file } of leaves) if (type === "markdown" || views.has(type)) await new Leaf(group).setViewState({ type, state: { file } });
    }
  }
};

// The right sidebar's edge, dragged as in Obsidian.
const handle = workspace.rightSplit.containerEl.createDiv({ cls: "stand-in-handle workspace-leaf-resize-handle" });
handle.addEventListener("pointerdown", (down) => {
  handle.setPointerCapture(down.pointerId);
  const move = ({ clientX }) => workspace.rightSplit.setSize(Math.max(200, window.innerWidth - clientX));
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", () => handle.removeEventListener("pointermove", move), { once: true });
});

// --- Menus, notices, dialogs, settings ---
/** Escape closes the newest of these first, and goes no further. */
const closers = [];
const closesOnEscape = (close) => {
  closers.push(close);
  return () => closers.includes(close) && closers.splice(closers.indexOf(close), 1);
};
window.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || closers.length === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closers.at(-1)();
  },
  true,
);

class Menu {
  items = [];
  addItem(build) {
    const item = { title: "", run: () => {}, setTitle: (title) => ((item.title = title), item), setIcon: () => item, onClick: (run) => ((item.run = run), item) };
    build(item);
    this.items.push(item);
    return this;
  }
  showAtMouseEvent({ clientX, clientY }) {
    const el = document.body.createDiv({ cls: "menu" });
    Object.assign(el.style, { left: `${clientX}px`, top: `${clientY}px` });
    const close = () => {
      forget();
      el.remove();
      window.removeEventListener("pointerdown", outside, true);
    };
    const outside = (event) => el.contains(event.target) || close();
    const forget = closesOnEscape(close);
    window.addEventListener("pointerdown", outside, true);
    for (const { title, run } of this.items) {
      const row = el.createDiv({ cls: "menu-item" });
      row.createDiv({ cls: "menu-item-title", text: title });
      row.addEventListener("click", () => {
        close();
        run();
      });
    }
  }
}

const noticeBox = document.body.createDiv({ cls: "notice-container" });
class Notice {
  constructor(message, duration = 5000) {
    this.noticeEl = noticeBox.createDiv({ cls: "notice", text: message });
    this.noticeEl.addEventListener("click", () => this.hide());
    if (duration > 0) setTimeout(() => this.hide(), duration);
  }
  setMessage(message) {
    this.noticeEl.textContent = message;
  }
  hide() {
    this.noticeEl.remove();
  }
}

class Modal {
  constructor(theApp) {
    this.app = theApp;
    this.containerEl = document.createElement("div");
    this.containerEl.className = "modal-container";
    this.modalEl = this.containerEl.createDiv({ cls: "modal" });
    this.titleEl = this.modalEl.createDiv({ cls: "modal-title" });
    this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
    this.containerEl.addEventListener("click", ({ target }) => target === this.containerEl && this.close());
  }
  setTitle(title) {
    this.titleEl.textContent = title;
    return this;
  }
  open() {
    document.body.append(this.containerEl);
    this.forget = closesOnEscape(() => this.close());
    this.onOpen?.();
  }
  close() {
    if (!this.containerEl.isConnected) return;
    this.forget();
    this.containerEl.remove();
    this.onClose?.();
  }
}

/** One control of a settings row, over a real input or button; every setter returns the control, as Obsidian's do. */
const control = (el, read) => {
  const self = {
    setValue: (value) => ((el.type === "checkbox" ? (el.checked = value) : (el.value = value)), self),
    onChange: (run) => (el.addEventListener("change", () => run(read())), self),
    setLimits: (min, max, step) => (Object.assign(el, { min, max, step }), self),
    setDynamicTooltip: () => self,
    addOptions: (options) => (Object.entries(options).forEach(([value, text]) => (el.createEl("option", { text }).value = value)), self),
    setButtonText: (text) => ((el.textContent = text), self),
    setCta: () => (el.classList.add("mod-cta"), self),
    setWarning: () => (el.classList.add("mod-warning"), self),
    setDestructive: () => (el.classList.add("mod-warning"), self),
    setDisabled: (disabled) => ((el.disabled = disabled), self),
    onClick: (run) => (el.addEventListener("click", run), self),
  };
  return self;
};

class Setting {
  constructor(containerEl) {
    this.settingEl = containerEl.createDiv({ cls: "setting-item" });
    const info = this.settingEl.createDiv({ cls: "setting-item-info" });
    this.nameEl = info.createDiv({ cls: "setting-item-name" });
    this.descEl = info.createDiv({ cls: "setting-item-description" });
    this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
  }
  setName(name) {
    this.nameEl.textContent = name;
    return this;
  }
  setDesc(desc) {
    this.descEl.textContent = desc;
    return this;
  }
  setHeading() {
    this.settingEl.classList.add("setting-item-heading");
    return this;
  }
  add(tag, type, build, read = (el) => el.value) {
    const el = this.controlEl.createEl(tag, type ? { attr: { type } } : {});
    build(control(el, () => read(el)));
    return this;
  }
  addButton = (build) => this.add("button", null, build);
  addText = (build) => this.add("input", "text", build);
  addDropdown = (build) => this.add("select", null, build);
  addToggle = (build) => this.add("input", "checkbox", build, (el) => el.checked);
  addSlider = (build) => this.add("input", "range", build, (el) => Number(el.value));
}

class PluginSettingTab {
  constructor(theApp, plugin) {
    Object.assign(this, { app: theApp, plugin, id: plugin.manifest.id, containerEl: document.createElement("div") });
  }
  update() {
    this.settingItems = this.getSettingDefinitions();
    if (setting.activeTab !== this) return;
    this.containerEl.replaceChildren();
    const draw = (items) => {
      for (const item of items) {
        if (item.visible === false || (typeof item.visible === "function" && !item.visible())) continue;
        if (item.items) {
          if (item.heading) new Setting(this.containerEl).setName(item.heading).setHeading();
          draw(item.items);
        } else {
          const row = new Setting(this.containerEl).setName(item.name).setDesc(item.desc ?? "");
          item.render?.(row);
        }
      }
    };
    draw(this.settingItems);
  }

}

const settingsWindow = new Modal();
settingsWindow.modalEl.classList.add("mod-settings");
settingsWindow.onClose = () => (setting.activeTab = null);
const tabs = new Map();
const setting = {
  activeTab: null,
  open: () => settingsWindow.open(),
  openTabById: (id) => {
    setting.activeTab = tabs.get(id);
    settingsWindow.contentEl.replaceChildren(setting.activeTab.containerEl);
    setting.activeTab.update();
  },
  close: () => settingsWindow.close(),
};

// --- The app ---
const commands = {
  commands: {},
  executeCommandById: (id) => {
    const command = commands.commands[id];
    if (!command) return false;
    if (command.checkCallback) return command.checkCallback(true) && (command.checkCallback(false), true);
    command.callback();
    return true;
  },
};
const addCommand = (command) => (commands.commands[command.id] = command);

const app = {
  appId: APP_ID,
  vault,
  metadataCache,
  workspace,
  commands,
  setting,
  dragManager: { draggable: null },
  isDarkMode: () => document.body.classList.contains("theme-dark"),
  changeTheme: (name) => {
    document.body.classList.toggle("theme-dark", name === "obsidian");
    document.body.classList.toggle("theme-light", name !== "obsidian");
    store("theme", name);
    workspace.trigger("css-change");
  },
  loadLocalStorage: stored,
  saveLocalStorage: store,
};
window.app = app;

class Plugin {
  undo = [];
  constructor(theApp, itsManifest) {
    Object.assign(this, { app: theApp, manifest: itsManifest });
  }
  register = (undo) => void this.undo.push(undo);
  registerEvent = ({ off }) => this.register(off);
  registerView = (type, make) => void views.set(type, make);
  registerHoverLinkSource() {}
  registerObsidianProtocolHandler() {}
  addSettingTab = (tab) => void tabs.set(tab.id, tab);
  addCommand = (command) => addCommand({ ...command, id: `${this.manifest.id}:${command.id}`, name: `${this.manifest.name}: ${command.name}` });
  addRibbonIcon = (icon, title, run) => {
    const button = ribbon.createEl("button", { text: icons.has(icon) ? "" : title.split(" ").at(-1), cls: "side-dock-ribbon-action", attr: { "aria-label": title } });
    drawIcon(button, icon);
    button.addEventListener("click", run);
    return button;
  };
  loadData = async () => stored("plugin-data");
  saveData = async (data) => store("plugin-data", data);
}

/** What `Platform` says of the computer. */
const Platform = { isMacOS: navigator.userAgent.includes("Mac"), isIosApp: false };

const Keymap = {
  isModEvent: (event) => {
    if (!event) return false;
    const mod = /Mac/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
    if (!mod) return event.button === 1 ? "tab" : false;
    return event.altKey ? (event.shiftKey ? "window" : "split") : "tab";
  },
};

// --- The file list ---
const fileMenu = (item) => (event) => {
  event.preventDefault();
  const menu = new Menu();
  workspace.trigger("file-menu", menu, item, "file-explorer-context-menu");
  menu.showAtMouseEvent(event);
};
const drawFolder = (folder, into) => {
  const sorted = [...folder.children].sort((a, b) => Boolean(b.children) - Boolean(a.children) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const item of sorted) {
    const kind = item.children ? "folder" : "file";
    const row = into.createDiv({ cls: `nav-${kind}-title`, text: item.basename ?? item.name, attr: { "data-path": item.path, draggable: "true" } });
    row.addEventListener("contextmenu", fileMenu(item));
    row.addEventListener("dragstart", () => (app.dragManager.draggable = { type: kind, file: item }));
    row.addEventListener("dragend", () => (app.dragManager.draggable = null));
    if (!item.children) {
      row.addEventListener("click", (event) => void workspace.getLeaf(Keymap.isModEvent(event) || false).openFile(item));
      continue;
    }
    const inside = into.createDiv({ cls: "nav-folder-children" });
    row.addEventListener("click", () => (inside.childElementCount ? inside.empty() : drawFolder(item, inside)));
  }
};
class FileList extends ItemView {
  getViewType = () => "file-explorer";
  getDisplayText = () => "Files";
  async onOpen() {
    drawFolder(root, this.contentEl);
  }
}
views.set("file-explorer", (leaf) => new FileList(leaf));

// --- Start ---
document.body.createDiv({ cls: "status-bar", text: `${caches.size.toLocaleString("en")} notes · stand-in for Obsidian` });
if (stored("theme")) app.changeTheme(stored("theme"));
addCommand({ id: "app:reload", name: "Reload", callback: () => location.reload() });
addCommand({ id: "theme:toggle-light-dark", name: "Light or dark", callback: () => app.changeTheme(app.isDarkMode() ? "moonstone" : "obsidian") });

addCommand({
  id: "command-palette:open",
  name: "Command palette: Open command palette",
  callback: () => {
    const list = new Modal();
    list.modalEl.className = "prompt";
    list.modalEl.replaceChildren();
    const input = list.modalEl.createEl("input", { cls: "prompt-input", attr: { type: "text", placeholder: "Type a command…" } });
    const results = list.modalEl.createDiv({ cls: "prompt-results" });
    const draw = () => {
      results.replaceChildren();
      for (const { id, name } of Object.values(commands.commands)) {
        if (!name.toLowerCase().includes(input.value.toLowerCase())) continue;
        results.createDiv({ cls: "suggestion-item", text: name }).addEventListener("click", () => {
          list.close();
          commands.executeCommandById(id);
        });
      }
    };
    input.addEventListener("input", draw);
    draw();
    list.open();
    input.focus();
  },
});
ribbon.createEl("button", { text: "Cmd", attr: { "aria-label": "Open command palette" } }).addEventListener("click", () => commands.executeCommandById("command-palette:open"));

// Obsidian draws a black label for whatever named thing is under the pointer, unless its style says --no-tooltip.
let named = null;
let label = null;
let wait = 0;
const dropLabel = () => {
  clearTimeout(wait);
  label?.remove();
  label = null;
};
document.addEventListener("pointerover", ({ target }) => {
  const over = target.closest("[aria-label]");
  if (over === named) return;
  dropLabel();
  named = over;
  if (over === null || getComputedStyle(over).getPropertyValue("--no-tooltip").trim() === "true") return;
  wait = setTimeout(() => {
    if (!over.isConnected) return;
    label = document.body.createDiv({ cls: "tooltip", text: over.getAttribute("aria-label") });
    const box = over.getBoundingClientRect();
    const left = box.left + box.width / 2 - label.offsetWidth / 2;
    label.style.left = `${Math.max(4, Math.min(left, innerWidth - label.offsetWidth - 4))}px`;
    label.style.top = `${box.bottom + 8 + label.offsetHeight > innerHeight ? box.top - 8 - label.offsetHeight : box.bottom + 8}px`;
  }, 500);
});
document.addEventListener("pointerdown", dropLabel, true);

/** Obsidian sends these outside the page; here the page's own fetch does, so a check that records fetch sees them. */
const requestUrl = async ({ url, method, headers, body }) => {
  const answer = await window.fetch(url, { method, headers, body });
  return { status: answer.status, headers: Object.fromEntries(answer.headers), arrayBuffer: await answer.arrayBuffer() };
};
/** Its static `readLocalFile` is asked for only on a vault with a folder on disk, which this one is not. */
class FileSystemAdapter {}

const modules = {
  obsidian: { addIcon, FileSystemAdapter, ItemView, Keymap, Modal, Notice, Platform, Plugin, PluginSettingTab, Setting, getAllTags: allTags, normalizePath: (path) => path.replace(/^\/+|\/+$/g, ""), parseLinktext, requestUrl },
  // The plugin asks for this at load and uses it only on a vault with a folder on disk.
  os: { hostname: () => "browser" },
};
const module = { exports: {} };
const source = await (await fetch("/main.js")).text();
new Function("require", "module", "exports", `${source}\n//# sourceURL=main.js`)((name) => modules[name], module, module.exports);
const plugin = new module.exports.default(app, manifest);
await plugin.onload();
await restoreLayout();
workspace.layoutReady = true;
for (const callback of ready.splice(0)) callback();
metadataCache.trigger("resolved");
// A person's reload brings the panes back, as Obsidian's does.
window.addEventListener("pagehide", () => void workspace.saveLayout());
// The reload checks wait for the test helper that loads last in Obsidian; here nothing loads after this line.
window.wdioObsidianService = true;
document.body.dataset.standInReady = "true";
