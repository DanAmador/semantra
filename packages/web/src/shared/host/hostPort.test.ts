import { afterEach, describe, expect, it, vi } from "vitest";

import { browserHost } from "./browserHost";
import { getHost, isEmbedded, setHost } from "./currentHost";
import { createHostCommands, createHostValue, type HostPort } from "./hostPort";

import { useThemeStore } from "@/shared/lib/theme/themeStore";

describe("createHostValue", () => {
  it("reads, tells each listener of a change once, and stops telling one that left", () => {
    const value = createHostValue(1);
    const heard: number[] = [];
    const stop = value.subscribe((next) => heard.push(next));
    value.set(2);
    value.set(2);
    stop();
    value.set(3);
    expect(value.get()).toBe(3);
    expect(heard).toEqual([2]);
  });
});

describe("createHostCommands", () => {
  it("keeps the last command sent before anyone listens and hands it to the first listener", () => {
    const commands = createHostCommands();
    commands.emit({ kind: "show-vault" });
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    const heard: string[] = [];
    commands.onCommand((command) => heard.push(command.kind));
    commands.emit({ kind: "show-vault" });
    expect(heard).toEqual(["show-items", "show-vault"]);
  });
});

describe("the current host", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is the browser by default, and setHost returns the undo", () => {
    expect(getHost()).toBe(browserHost);
    expect(isEmbedded()).toBe(false);
    const fake: HostPort = { ...browserHost, kind: "obsidian" };
    const undo = setHost(fake);
    expect(getHost()).toBe(fake);
    expect(isEmbedded()).toBe(true);
    undo();
    expect(getHost()).toBe(browserHost);
  });

  // Two mounts that overlap: whichever goes first, the one still mounted keeps its host (F1).
  it("an undo in either order leaves the host of the mount still standing", () => {
    const first: HostPort = { ...browserHost, kind: "obsidian" };
    const second: HostPort = { ...browserHost, kind: "obsidian" };
    const undoFirst = setHost(first);
    const undoSecond = setHost(second);
    undoFirst();
    expect(getHost()).toBe(second);
    undoSecond();
    expect(getHost()).toBe(browserHost);

    const undoA = setHost(first);
    const undoB = setHost(second);
    undoB();
    expect(getHost()).toBe(first);
    undoB();
    expect(getHost()).toBe(first);
    undoA();
    expect(getHost()).toBe(browserHost);
  });

  it("the browser host lends nothing it does not have", () => {
    expect(browserHost.vault.get()).toBeNull();
    expect(browserHost.activeNote.get()).toBeNull();
    expect(browserHost.openNote).toBeUndefined();
    expect(browserHost.hoverNote).toBeUndefined();
    expect(browserHost.drops).toBeUndefined();
    expect(browserHost.openExternal).toBeUndefined();
    expect(browserHost.preferredLayout).toBeUndefined();
  });

  it("the browser host's theme follows the app's own, with a stable value per mode", () => {
    useThemeStore.setState({ theme: "light" });
    const first = browserHost.theme.get();
    expect(browserHost.theme.get()).toBe(first);
    const heard: string[] = [];
    const stop = browserHost.theme.subscribe((theme) => heard.push(theme.mode));
    useThemeStore.setState({ theme: "dark" });
    stop();
    expect(heard).toEqual(["dark"]);
    expect(browserHost.theme.get()).toEqual({ mode: "dark" });
  });
});
