// packages/obsidian-plugin/src/host/view.ts
import { ItemView, type HoverPopover, type WorkspaceLeaf } from "obsidian";

import type { HostPort } from "../../../web/src/shared/host/hostPort";

import { SEMANTRA_ICON } from "./icon";
import type { ObsidianHost } from "./obsidianHost";
import { PLACEHOLDER_COPY, planMount, type MountSlot } from "./singleMount";
import { keepAboveStatusBar } from "./statusBarRoom";

export type MountApp = (element: HTMLElement, host: HostPort) => { unmount(): void };

/** Semantra's pane: an alternative view (ticket 008), the app mounted natively into its content element. */
export class SemantraView extends ItemView {
  /** Obsidian's page previews attach here (`hover-link`'s hoverParent). */
  hoverPopover: HoverPopover | null = null;
  private mounted: { unmount(): void } | null = null;
  private leaveStatusBar: () => void = () => {};

  constructor(
    leaf: WorkspaceLeaf,
    private readonly viewType: string,
    private readonly host: ObsidianHost,
    private readonly mount: MountApp,
    /** The one live mount of this plugin load (F1). */
    private readonly slot: MountSlot<SemantraView>,
    /** Show the view that holds the app, or open one in the main window. */
    private readonly goTo: () => void,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return this.viewType;
  }

  getDisplayText(): string {
    return "Semantra";
  }

  getIcon(): string {
    return SEMANTRA_ICON;
  }

  async onOpen(): Promise<void> {
    // Obsidian draws a black label for whatever is under the pointer, and it stays when Esc takes that thing away.
    const doc = this.contentEl.ownerDocument;
    this.registerDomEvent(
      doc,
      "keydown",
      (event) => {
        if (event.key === "Escape") doc.body.querySelectorAll(":scope > .tooltip").forEach((label) => label.remove());
      },
      { capture: true },
    );
    this.render();
  }

  /** Mount here when no view holds the app any more (a placeholder revealed after the other closed). */
  takeOver(): void {
    if (!this.mounted) this.render();
  }

  private render(): void {
    this.contentEl.empty();
    const holder = this.slot.holder();
    const plan = planMount({
      inMainWindow: this.contentEl.ownerDocument === document,
      heldElsewhere: holder !== null && holder !== this,
    });
    if (plan !== "mount") {
      this.renderPlaceholder(PLACEHOLDER_COPY[plan]);
      return;
    }
    this.slot.claim(this);
    if (this.host.vault.get() === null) this.host.refresh("open");
    this.host.setHoverParent(this);
    try {
      this.mounted = this.mount(this.contentEl, this.host);
      this.leaveStatusBar = keepAboveStatusBar(this.contentEl);
    } catch (error) {
      // A failed mount must not keep the slot, or every later view shows a placeholder.
      this.host.setHoverParent(null);
      this.slot.release(this);
      throw error;
    }
  }

  private renderPlaceholder(message: string): void {
    const box = this.contentEl.createDiv({ cls: "pane-empty semantra-pane-empty" });
    box.createDiv({ text: message });
    const button = box.createEl("button", { text: PLACEHOLDER_COPY.goTo, cls: "mod-cta" });
    button.addEventListener("click", () => this.goTo());
  }

  async onClose(): Promise<void> {
    if (!this.mounted) return;
    this.leaveStatusBar();
    this.mounted.unmount();
    this.mounted = null;
    this.host.setHoverParent(null);
    this.slot.release(this);
  }
}
