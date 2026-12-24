import { afterEach, describe, expect, it, vi } from "vitest";

const vault = vi.hoisted(() => ({ id: "imported-vault-abc" as string | null, present: true, listeners: new Set<() => void>() }));
vi.mock("./hostVaultSync", () => ({
  hostVaultDatasetId: () => vault.id,
  presentHostVaultDatasetId: () => (vault.present ? vault.id : null),
  onHostVaultReady: (listener: () => void) => {
    vault.listeners.add(listener);
    return () => vault.listeners.delete(listener);
  },
}));
vi.mock("./vaultDrop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vaultDrop")>()),
  showOnlyVaultItems: vi.fn(async () => undefined),
  withVaultDrop: vi.fn(async (_id: string, body: (claim: { isCurrent: () => boolean; signal: AbortSignal }) => Promise<void>) =>
    body({ isCurrent: () => true, signal: new AbortController().signal }),
  ),
}));
vi.mock("./openInSemantra", () => ({ openInSemantra: vi.fn(async () => undefined) }));
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({ setStructuralEnabled: vi.fn(async () => undefined) }));

import { runHostCommand } from "./hostCommandRunner";
import { handleHostCommand, startHostCommands } from "./hostCommands";
import { openInSemantra } from "./openInSemantra";
import { showOnlyVaultItems, withVaultDrop } from "./vaultDrop";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { createHostCommands, createHostValue } from "@/shared/host/hostPort";
import { __resetClockForTest, __setClockForTest } from "@/shared/lib/deterministicClock";

const ready = () => {
  vault.id = "imported-vault-abc";
  vault.present = true;
  for (const listener of [...vault.listeners]) listener();
};

describe("the host's commands (plugin spec §9, §10)", () => {
  afterEach(() => {
    vi.clearAllMocks();
    __resetClockForTest();
    vault.id = "imported-vault-abc";
    vault.present = true;
    vault.listeners.clear();
  });

  const wholeVaultQueries = () => {
    const plan = (operation: object) => ({
      kind: "remote",
      plan: { kind: "remote", connectorId: "imported", sourceId: "imported-vault-abc", sourceName: "Vault", operation },
    });
    useNamedQueryStore.setState({
      queries: [
        { id: "load-1", handle: "load_1", label: "Load", enabled: false, producer: plan({ kind: "load" }) },
        { id: "vault-drop:imported-vault-abc", handle: "from_obsidian", label: "From Obsidian: f/", enabled: true, producer: plan({ kind: "load", within: { roots: ["f"] } }) },
      ],
    } as never);
  };

  it("Show in Semantra shows only those items, through the exclusive load", async () => {
    await handleHostCommand({ kind: "show-items", items: { notes: ["a.md"], folders: ["folder"] } });
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["a.md"], folders: ["folder"] });
  });

  it("a Local view shows the note and what lies within its depth, labelled for Scene Queries", async () => {
    await handleHostCommand({ kind: "local-view", path: "area/Note.md", depth: 2 });
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["area/Note.md"], folders: [] }, { hops: 2, label: "Note and its links, 2 deep", command: "Show the open note" });
  });

  it("a Local view at depth 1 names its depth, and a note with no folder keeps its whole name", async () => {
    await handleHostCommand({ kind: "local-view", path: "Idea.v2.md", depth: 1 });
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["Idea.v2.md"], folders: [] }, { hops: 1, label: "Idea.v2 and its links", command: "Show the open note" });
  });

  it("a Local view that comes before the vault's Dataset exists waits for it, like Show in Semantra", () => {
    vault.id = null;
    vault.present = false;
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "local-view", path: "a.md", depth: 2 });
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    ready();
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["a.md"], folders: [] }, { hops: 2, label: "a and its links, 2 deep", command: "Show the open note" });
    stop();
  });

  it("Show the whole vault switches the drop off and the vault's own load back on", async () => {
    const plan = (operation: object) => ({
      kind: "remote",
      plan: { kind: "remote", connectorId: "imported", sourceId: "imported-vault-abc", sourceName: "Vault", operation },
    });
    useNamedQueryStore.setState({
      queries: [
        { id: "load-1", handle: "load_1", label: "Load", enabled: false, producer: plan({ kind: "load" }) },
        { id: "vault-drop:imported-vault-abc", handle: "from_obsidian", label: "From Obsidian: f/", enabled: true, producer: plan({ kind: "load", within: { roots: ["f"] } }) },
      ],
    } as never);
    await handleHostCommand({ kind: "show-vault" });
    expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["vault-drop:imported-vault-abc", false], ["load-1", true]]);
  });

  it("a command that comes before the vault's Dataset exists waits for it, then shows only those items", () => {
    vault.id = null;
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    expect(vault.listeners.size).toBe(1);
    ready();
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["a.md"], folders: [] });
    expect(vault.listeners.size).toBe(0);
    stop();
  });

  it.each([
    ["from a closed pane, sent before the app listens", true],
    ["to an open pane", false],
  ])("Show the whole vault before the vault's Dataset exists waits for it: %s", async (_name, sentFirst) => {
    vault.id = null;
    vault.present = false;
    wholeVaultQueries();
    const commands = createHostCommands();
    if (sentFirst) commands.emit({ kind: "show-vault" });
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    if (!sentFirst) commands.emit({ kind: "show-vault" });
    expect(withVaultDrop).not.toHaveBeenCalled();
    ready();
    await vi.waitFor(() => expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["vault-drop:imported-vault-abc", false], ["load-1", true]]));
    expect(vault.listeners.size).toBe(0);
    stop();
  });

  it("Show the whole vault is still kept when a big vault takes longer than other commands wait", async () => {
    vault.id = null;
    vault.present = false;
    wholeVaultQueries();
    let time = 1_000;
    const delays: number[] = [];
    __setClockForTest({ now: () => time, schedule: (_callback, delay) => delays.push(delay) as never, cancel: () => undefined });
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-vault" });
    expect(delays).toEqual([180_000]);
    time += 60_000;
    ready();
    await vi.waitFor(() => expect(withVaultDrop).toHaveBeenCalledOnce());
    stop();
  });

  it("a command that comes after the Dataset exists runs at once, with no wait", () => {
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(showOnlyVaultItems).toHaveBeenCalledOnce();
    expect(vault.listeners.size).toBe(0);
    stop();
  });

  it("an id whose Dataset was removed waits as for a first import, then shows only those items", () => {
    vault.present = false;
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    expect(vault.listeners.size).toBe(1);
    ready();
    expect(showOnlyVaultItems).toHaveBeenCalledOnce();
    stop();
  });

  it("Show the whole vault takes the drop first, and the switching waits for the drop still running to end", async () => {
    let start: () => void = () => undefined;
    vi.mocked(withVaultDrop).mockImplementationOnce(
      (_id, body) => new Promise((resolve) => (start = () => resolve(body({ isCurrent: () => true, signal: new AbortController().signal })))),
    );
    wholeVaultQueries();
    const done = handleHostCommand({ kind: "show-vault" });
    await Promise.resolve();
    expect(withVaultDrop).toHaveBeenCalledWith("imported-vault-abc", expect.any(Function));
    expect(setStructuralEnabled).not.toHaveBeenCalled();
    start();
    await done;
    expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["vault-drop:imported-vault-abc", false], ["load-1", true]]);
  });

  it("a drop that comes during Show the whole vault wins: the vault's load is not switched back on", async () => {
    let current = true;
    vi.mocked(withVaultDrop).mockImplementationOnce(async (_id, body) => body({ isCurrent: () => current, signal: new AbortController().signal }));
    vi.mocked(setStructuralEnabled).mockImplementationOnce(async () => {
      current = false;
    });
    wholeVaultQueries();
    await handleHostCommand({ kind: "show-vault" });
    expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["vault-drop:imported-vault-abc", false]]);
  });

  it("Show the whole vault with no vault Dataset says so, and does nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vault.present = false;
    await handleHostCommand({ kind: "show-vault" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no vault"));
    expect(setStructuralEnabled).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("an item command with no vault Dataset says so, and does nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vault.present = false;
    await handleHostCommand({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("no vault"));
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  // F13: the wait's warnings name the command that waited.
  it("a Local view whose vault never arrives says Show the open note did nothing", () => {
    vault.id = null;
    let time = 1_000;
    const timers: (() => void)[] = [];
    __setClockForTest({
      now: () => time,
      schedule: (callback) => {
        timers.push(callback);
        return timers.length as never;
      },
      cancel: () => undefined,
    });
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "local-view", path: "a.md", depth: 1 });
    time += 60_000;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    timers.forEach((timer) => timer());
    expect(warn).toHaveBeenCalledWith("Semantra: Show the open note did nothing. The vault did not arrive within 15 s.");
    warn.mockRestore();
    stop();
  });

  it("an item command with no vault Dataset names itself in the warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vault.present = false;
    await handleHostCommand({ kind: "local-view", path: "a.md", depth: 1 });
    await handleHostCommand({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(warn.mock.calls.map(([message]) => String(message).split(".")[0])).toEqual([
      "Semantra: Show the open note did nothing",
      "Semantra: Show in Semantra did nothing",
    ]);
    warn.mockRestore();
  });

  it("a newer command replaces a waiting one", () => {
    vault.id = null;
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["old.md"], folders: [] } });
    commands.emit({ kind: "show-items", items: { notes: ["new.md"], folders: [] } });
    expect(vault.listeners.size).toBe(1);
    ready();
    expect(showOnlyVaultItems).toHaveBeenCalledOnce();
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["new.md"], folders: [] });
    stop();
  });

  it("stopping drops a wait", () => {
    vault.id = null;
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(vault.listeners.size).toBe(1);
    stop();
    expect(vault.listeners.size).toBe(0);
  });

  it("a wait ends at its deadline on its own: a Dataset that arrives later shows nothing, and no listener remains", () => {
    vault.id = null;
    let time = 1_000;
    const timers: { callback: () => void; at: number }[] = [];
    __setClockForTest({
      now: () => time,
      schedule: (callback, delay) => {
        timers.push({ callback, at: time + delay });
        return timers.length as never;
      },
      cancel: () => undefined,
    });
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    expect(vault.listeners.size).toBe(1);
    time = 1_000 + 60_000;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const timer of timers) if (timer.at <= time) timer.callback();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("did not arrive"));
    expect(vault.listeners.size).toBe(0);
    ready();
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    warn.mockRestore();
    stop();
  });

  it("a Dataset that arrives after the deadline, before the timer ran, shows nothing either", () => {
    vault.id = null;
    let time = 1_000;
    __setClockForTest({ now: () => time, schedule: () => 0 as never, cancel: () => undefined });
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    commands.emit({ kind: "show-items", items: { notes: ["a.md"], folders: [] } });
    time += 60_000;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    ready();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("after the wait ended"));
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    expect(vault.listeners.size).toBe(0);
    warn.mockRestore();
    stop();
  });

  it("a drop goes the commands' own way: it waits for a first import, and a newer command replaces its wait", () => {
    vault.id = null;
    const commands = createHostCommands();
    const stop = startHostCommands({ onCommand: commands.onCommand } as never);
    runHostCommand({ kind: "show-items", items: { notes: ["dropped.md"], folders: [] } });
    expect(showOnlyVaultItems).not.toHaveBeenCalled();
    expect(vault.listeners.size).toBe(1);
    commands.emit({ kind: "show-items", items: { notes: ["newer.md"], folders: [] } });
    expect(vault.listeners.size).toBe(1);
    ready();
    expect(showOnlyVaultItems).toHaveBeenCalledOnce();
    expect(showOnlyVaultItems).toHaveBeenCalledWith("imported-vault-abc", { notes: ["newer.md"], folders: [] });
    stop();
    // With no command listener running (no embedded mount), a drop says so and does nothing.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    runHostCommand({ kind: "show-items", items: { notes: ["later.md"], folders: [] } });
    expect(showOnlyVaultItems).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("did nothing"));
    warn.mockRestore();
  });

  // F7: Open in Semantra from a closed pane saved the Scene before the vault came in.
  describe("Open in Semantra", () => {
    const hostWith = (snapshot: object | null) => {
      const commands = createHostCommands();
      const host = { onCommand: commands.onCommand, vault: createHostValue(snapshot) };
      return { commands, stop: startHostCommands(host as never) };
    };

    it("waits for the vault's Dataset when the host has a vault and the Dataset is not in yet", () => {
      vault.id = null;
      vault.present = false;
      const { commands, stop } = hostWith({ name: "Second Brain", notes: [] });
      commands.emit({ kind: "open-in-semantra" });
      expect(openInSemantra).not.toHaveBeenCalled();
      expect(vault.listeners.size).toBe(1);
      ready();
      expect(openInSemantra).toHaveBeenCalledOnce();
      stop();
    });

    it("runs at once when the vault's Dataset is in", () => {
      const { commands, stop } = hostWith({ name: "Second Brain", notes: [] });
      commands.emit({ kind: "open-in-semantra" });
      expect(openInSemantra).toHaveBeenCalledOnce();
      expect(vault.listeners.size).toBe(0);
      stop();
    });

    it("runs at once when the host has no vault: the Scene as it is", () => {
      vault.id = null;
      vault.present = false;
      const { commands, stop } = hostWith(null);
      commands.emit({ kind: "open-in-semantra" });
      expect(openInSemantra).toHaveBeenCalledOnce();
      stop();
    });
  });
});
