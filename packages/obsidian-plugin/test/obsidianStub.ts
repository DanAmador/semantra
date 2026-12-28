// packages/obsidian-plugin/test/obsidianStub.ts
// The part of Obsidian the plugin's start-up and view touch at run time, as the shortest fakes that work.
// `obsidian` ships types only, so vitest.config.mts aliases it to this module: whatever imports "obsidian" at run time
// (plugin.ts, view.ts) gets these. plugin.test.ts builds its fake Plugin on top; view.test.ts uses `fakeLeaf` alone.

/** The document of the main window, which the code under test compares a view's document with. */
export const MAIN_DOCUMENT = { name: "main window", querySelector: () => null } as unknown as Document;
export const POPOUT_DOCUMENT = { name: "popout window", querySelector: () => null } as unknown as Document;

export interface FakeEl {
  tag: string;
  text: string;
  cls: string;
  ownerDocument: Document;
  style: Record<string, string>;
  children: FakeEl[];
  listeners: Record<string, (() => void)[]>;
  empty(): void;
  createDiv(options?: { text?: string; cls?: string }): FakeEl;
  createEl(tag: string, options?: { text?: string; cls?: string }): FakeEl;
  addEventListener(name: string, listener: () => void): void;
  click(): void;
}

export const fakeEl = (ownerDocument: Document, tag = "div", options: { text?: string; cls?: string } = {}): FakeEl => {
  const el: FakeEl = {
    tag,
    text: options.text ?? "",
    cls: options.cls ?? "",
    ownerDocument,
    style: {},
    children: [],
    listeners: {},
    empty: () => void (el.children = []),
    createEl: (childTag, childOptions) => {
      const child = fakeEl(ownerDocument, childTag, childOptions);
      el.children.push(child);
      return child;
    },
    createDiv: (childOptions) => el.createEl("div", childOptions),
    addEventListener: (name, listener) => void (el.listeners[name] ??= []).push(listener),
    click: () => (el.listeners.click ?? []).forEach((listener) => listener()),
  };
  return el;
};

/** Every element in the tree under `el`, `el` included. */
export const allEls = (el: FakeEl): FakeEl[] => [el, ...el.children.flatMap(allEls)];

export interface FakeLeaf {
  containerEl: FakeEl;
  contentEl: FakeEl;
  view: unknown;
}

export const fakeLeaf = (ownerDocument: Document = MAIN_DOCUMENT): FakeLeaf => {
  const contentEl = fakeEl(ownerDocument);
  return { containerEl: contentEl, contentEl, view: null };
};

export class ItemView {
  readonly containerEl: FakeEl;
  readonly contentEl: FakeEl;
  constructor(readonly leaf: FakeLeaf) {
    this.containerEl = leaf.containerEl;
    this.contentEl = leaf.contentEl;
  }

  /** Listeners a view registers for its life; Obsidian removes them when it closes. */
  registerDomEvent(): void {}
}

/** Notices shown, in order: what a test reads to see that the person was told. */
export const notices: string[] = [];
/** Every Notice made, to read what it was updated to and whether it was hidden (a progress notice). */
export const madeNotices: Notice[] = [];
export class Notice {
  readonly updates: string[] = [];
  hidden = false;
  constructor(message: string) {
    notices.push(message);
    madeNotices.push(this);
  }
  setMessage(message: string): void {
    this.updates.push(message);
  }
  hide(): void {
    this.hidden = true;
  }
}

/** The settings and buttons of a Setting row, as the settings tab and the dialog build them (ticket 075). */
export class FakeButton {
  text = "";
  cta = false;
  warning = false;
  disabled = false;
  private handler: () => unknown = () => undefined;
  setButtonText(text: string): this {
    this.text = text;
    return this;
  }
  setCta(): this {
    this.cta = true;
    return this;
  }
  setWarning(): this {
    this.warning = true;
    return this;
  }
  setDestructive(): this {
    return this.setWarning();
  }
  setDisabled(disabled: boolean): this {
    this.disabled = disabled;
    return this;
  }
  onClick(handler: () => unknown): this {
    this.handler = handler;
    return this;
  }
  /** A click, resolving when the handler has finished. */
  click(): Promise<unknown> {
    return Promise.resolve(this.handler());
  }
}

class FakeControl<T> {
  private handler: (value: T) => unknown = () => undefined;
  constructor(public value: T) {}
  setValue(value: T): this { this.value = value; return this; }
  onChange(handler: (value: T) => unknown): this { this.handler = handler; return this; }
  addOptions(): this { return this; }
  setLimits(): this { return this; }
  change(value: T): Promise<unknown> {
    this.value = value;
    return Promise.resolve(this.handler(value));
  }
}

type Definition = import("obsidian").SettingDefinitionItem;

const settingOf = new WeakMap<FakeEl, Setting>();
export class Setting {
  name = "";
  desc = "";
  heading = false;
  readonly buttons: FakeButton[] = [];
  constructor(containerEl: FakeEl) {
    settingOf.set(containerEl.createDiv({ cls: "setting-item" }), this);
  }
  setName(name: string): this {
    this.name = name;
    return this;
  }
  setDesc(desc: string): this {
    this.desc = desc;
    return this;
  }
  setHeading(): this {
    this.heading = true;
    return this;
  }
  addButton(build: (button: FakeButton) => unknown): this {
    const button = new FakeButton();
    build(button);
    this.buttons.push(button);
    return this;
  }
  readonly controls: FakeControl<boolean | string | number>[] = [];
  addToggle(build: (control: FakeControl<boolean>) => unknown): this {
    return this.addControl(build, false);
  }
  addDropdown(build: (control: FakeControl<string>) => unknown): this {
    return this.addControl(build, "");
  }
  addText(build: (control: FakeControl<string>) => unknown): this {
    return this.addControl(build, "");
  }
  addSlider(build: (control: FakeControl<number>) => unknown): this {
    return this.addControl(build, 0);
  }
  private addControl<T extends boolean | string | number>(build: (control: FakeControl<T>) => unknown, initial: T): this {
    const control = new FakeControl<T>(initial);
    build(control);
    this.controls.push(control as FakeControl<boolean | string | number>);
    return this;
  }
}

/** The Setting rows built into `el`, in order. */
export const settingsIn = (el: FakeEl): Setting[] => el.children.flatMap((child) => settingOf.get(child) ?? []);

export class PluginSettingTab {
  readonly containerEl = fakeEl(MAIN_DOCUMENT);
  constructor(
    readonly app: unknown,
    readonly plugin: unknown,
  ) {}
  settingItems: Definition[] = [];
  getSettingDefinitions(): Definition[] { return []; }
  update(): void {
    this.settingItems = this.getSettingDefinitions();
    this.containerEl.empty();
    const draw = (items: Definition[]) => {
      for (const item of items) {
        if (item.visible === false || (typeof item.visible === "function" && !item.visible())) continue;
        if ("items" in item) {
          if ("heading" in item && item.heading) new Setting(this.containerEl).setName(item.heading).setHeading();
          draw(item.items ?? []);
        } else if ("name" in item) {
          const row = new Setting(this.containerEl).setName(item.name);
          if (typeof item.desc === "string") row.setDesc(item.desc);
          if ("render" in item) item.render?.(row as never, {} as never);
        }
      }
    };
    draw(this.settingItems);
  }
}

/** The dialogs opened and not yet closed, so a test can answer the one on screen. */
export const openModals: Modal[] = [];
export class Modal {
  readonly contentEl = fakeEl(MAIN_DOCUMENT);
  title = "";
  constructor(readonly app: unknown) {}
  setTitle(title: string): this {
    this.title = title;
    return this;
  }
  open(): void {
    openModals.push(this);
    (this as unknown as { onOpen?(): void }).onOpen?.();
  }
  close(): void {
    const at = openModals.indexOf(this);
    if (at >= 0) openModals.splice(at, 1);
    (this as unknown as { onClose?(): void }).onClose?.();
  }
}

/** An icon of the plugin's own, added to Obsidian's set. */
export const addIcon = (): void => {};
