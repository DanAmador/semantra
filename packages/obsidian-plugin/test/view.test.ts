// packages/obsidian-plugin/test/view.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ObsidianHost } from "../src/host/obsidianHost";
import { createMountSlot, PLACEHOLDER_COPY } from "../src/host/singleMount";
import { SemantraView, type MountApp } from "../src/host/view";

import { allEls, fakeLeaf, MAIN_DOCUMENT, notices, POPOUT_DOCUMENT } from "./obsidianStub";

vi.stubGlobal("document", MAIN_DOCUMENT);

/** The three things the view asks of the host: the vault read so far, a read, and the page-preview parent. */
const fakeHost = (vault: unknown = null) => {
  const calls: string[] = [];
  const host = {
    vault: { get: () => vault },
    refresh: vi.fn((reason?: string) => void calls.push(`refresh:${reason}`)),
    setHoverParent: vi.fn((parent: unknown) => void calls.push(parent === null ? "hover:none" : "hover:view")),
  };
  return { host: host as unknown as ObsidianHost, calls, spies: host };
};

const setup = (options: { vault?: unknown; mount?: MountApp } = {}) => {
  const slot = createMountSlot<SemantraView>();
  const unmount = vi.fn();
  const mount: MountApp = options.mount ?? vi.fn(() => ({ unmount }));
  const goTo = vi.fn();
  const { host, calls, spies } = fakeHost(options.vault);
  const open = async (leaf = fakeLeaf()) => {
    const view = new SemantraView(leaf as never, "semantra-view", host, mount, slot, goTo);
    await view.onOpen();
    return { view, leaf };
  };
  return { slot, mount, unmount, goTo, host, calls, spies, open };
};

const textsOf = (leaf: ReturnType<typeof fakeLeaf>) => allEls(leaf.contentEl).map((el) => el.text).filter(Boolean);

beforeEach(() => void (notices.length = 0));

describe("SemantraView (ticket 008, F1)", () => {
  it("names itself for Obsidian: its type, its title and its icon", () => {
    const { host, slot } = setup();
    const view = new SemantraView(fakeLeaf() as never, "semantra-local-view", host, vi.fn(), slot, vi.fn());
    expect(view.getViewType()).toBe("semantra-local-view");
    expect(view.getDisplayText()).toBe("Semantra");
    expect(view.getIcon()).toBe("git-fork");
  });

  it("opening in the main window mounts the app into its content element, reads the vault, and takes the page previews", async () => {
    const { open, mount, host, slot, calls } = setup();
    const { view, leaf } = await open();
    expect(mount).toHaveBeenCalledTimes(1);
    expect(mount).toHaveBeenCalledWith(leaf.contentEl, host);
    expect(slot.holder()).toBe(view);
    expect(calls).toEqual(["refresh:open", "hover:view"]);
    expect(leaf.contentEl.children).toEqual([]);
  });

  it("does not read the vault again when an earlier view already has a snapshot", async () => {
    const { open, spies, mount } = setup({ vault: { notes: [] } });
    await open();
    expect(mount).toHaveBeenCalledTimes(1);
    expect(spies.refresh).not.toHaveBeenCalled();
  });

  it("a second view while one holds the app shows a placeholder and does not mount (one Scene per load)", async () => {
    const { open, mount, slot, goTo, spies } = setup();
    const first = await open();
    const second = await open();
    expect(mount).toHaveBeenCalledTimes(1);
    expect(slot.holder()).toBe(first.view);
    expect(textsOf(second.leaf)).toEqual([PLACEHOLDER_COPY.elsewhere, PLACEHOLDER_COPY.goTo]);
    // The placeholder neither read the vault again nor took the previews.
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    expect(spies.setHoverParent).toHaveBeenCalledTimes(1);
    // Its button leads to the view that holds the app.
    allEls(second.leaf.contentEl).find((el) => el.tag === "button")!.click();
    expect(goTo).toHaveBeenCalledTimes(1);
  });

  it("a view in a popout window never mounts, even when nothing holds the app", async () => {
    const { open, mount, slot } = setup();
    const { leaf } = await open(fakeLeaf(POPOUT_DOCUMENT));
    expect(mount).not.toHaveBeenCalled();
    expect(slot.holder()).toBeNull();
    expect(textsOf(leaf)).toEqual([PLACEHOLDER_COPY.popout, PLACEHOLDER_COPY.goTo]);
  });

  it("closing the holder unmounts the app, lets go of the previews and frees the mount for the next view", async () => {
    const { open, unmount, slot, calls } = setup();
    const first = await open();
    await first.view.onClose();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(slot.holder()).toBeNull();
    expect(calls.at(-1)).toBe("hover:none");
    const next = await open();
    expect(slot.holder()).toBe(next.view);
    // Closing twice unmounts once.
    await first.view.onClose();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(slot.holder()).toBe(next.view);
  });

  it("closing a placeholder changes nothing: the holder keeps the app", async () => {
    const { open, unmount, slot } = setup();
    const first = await open();
    const second = await open();
    await second.view.onClose();
    expect(unmount).not.toHaveBeenCalled();
    expect(slot.holder()).toBe(first.view);
  });

  it("a placeholder takes the app over once the holder has closed, and clears its placeholder", async () => {
    const { open, mount, slot } = setup();
    const first = await open();
    const second = await open();
    await first.view.onClose();
    second.view.takeOver();
    expect(mount).toHaveBeenCalledTimes(2);
    expect(mount).toHaveBeenLastCalledWith(second.leaf.contentEl, expect.anything());
    expect(slot.holder()).toBe(second.view);
    expect(textsOf(second.leaf)).toEqual([]);
    // A view that already holds the app is not mounted a second time.
    second.view.takeOver();
    expect(mount).toHaveBeenCalledTimes(2);
  });

  it("a mount that throws gives the mount and the previews back, so the next view can mount", async () => {
    const boom = new Error("boom");
    const failing = vi.fn(() => {
      throw boom;
    });
    const { slot, host, calls } = setup();
    const view = new SemantraView(fakeLeaf() as never, "semantra-view", host, failing, slot, vi.fn());
    await expect(view.onOpen()).rejects.toBe(boom);
    expect(slot.holder()).toBeNull();
    expect(calls.at(-1)).toBe("hover:none");
    const unmount = vi.fn();
    const next = new SemantraView(fakeLeaf() as never, "semantra-view", host, vi.fn(() => ({ unmount })), slot, vi.fn());
    await next.onOpen();
    expect(slot.holder()).toBe(next);
  });
});
