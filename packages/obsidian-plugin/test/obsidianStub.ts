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
  // The settings tab's three other controls are built and ignored here.
  addToggle(build: (toggle: { setValue(value: boolean): unknown; onChange(handler: unknown): unknown }) => unknown): this {
    const toggle = { setValue: () => toggle, onChange: () => toggle };
    build(toggle);
    return this;
  }
  addDropdown(build: (dropdown: { addOptions(options: unknown): unknown; setValue(value: string): unknown; onChange(handler: unknown): unknown }) => unknown): this {
    const dropdown = { addOptions: () => dropdown, setValue: () => dropdown, onChange: () => dropdown };
    build(dropdown);
    return this;
  }
  addText(build: (text: { setValue(value: string): unknown; onChange(handler: unknown): unknown }) => unknown): this {
    const text = { setValue: () => text, onChange: () => text };
    build(text);
    return this;
  }
  addSlider(build: (slider: { setLimits(min: number, max: number, step: number): unknown; setValue(value: number): unknown; setDynamicTooltip(): unknown; onChange(handler: unknown): unknown }) => unknown): this {
    const slider = { setLimits: () => slider, setValue: () => slider, setDynamicTooltip: () => slider, onChange: () => slider };
    build(slider);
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
