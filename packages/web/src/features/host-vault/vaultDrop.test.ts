import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/entities/query/lib/runNamedQuery", () => ({ runNamedQuery: vi.fn(async () => undefined) }));
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: vi.fn(async () => undefined),
  removeStructuralQuery: vi.fn(),
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({ getImportedDataset: () => ({ name: "Vault · V" }) }));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: new Map([["imported-vault-abc", { connectorId: "imported" }]]) }) },
}));

import { dropLabel, showOnlyVaultItems, vaultDropQueryId, withVaultDrop } from "./vaultDrop";

import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { removeStructuralQuery, setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { __resetClockForTest, __setClockForTest } from "@/shared/lib/deterministicClock";

const signalOf = (call: number) => (vi.mocked(runNamedQuery).mock.calls[call]![1] as { signal?: AbortSignal }).signal;

const remote = (id: string, sourceId: string, enabled = true) => ({
  id, handle: id.replace(/\W/g, "_"), label: id, enabled,
  producer: { kind: "remote", plan: { kind: "remote", connectorId: "imported", sourceId, sourceName: sourceId, operation: { kind: "load" } } },
});

describe("showOnlyVaultItems (plugin spec §10, R15)", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({
      queries: [remote("load-vault", "imported-vault-abc"), remote("wd-load", "wd"), remote("off", "imported-vault-abc", false), { id: "g", handle: "g", label: "Grouping", producer: { kind: "grouping" } }],
    } as never);
  });
  afterEach(() => {
    vi.clearAllMocks();
    __resetClockForTest();
  });

  it("names what was dropped", () => {
    expect(dropLabel({ notes: [], folders: ["wayfinder"] })).toBe("From Obsidian: wayfinder/");
    expect(dropLabel({ notes: ["a/Note.md"], folders: [] })).toBe("From Obsidian: Note");
    expect(dropLabel({ notes: ["a.md", "b.md", "c.md"], folders: ["x"] })).toBe("From Obsidian: 3 notes and 1 folder");
  });

  // F13: a refusal names the command that ran.
  it("names the command that did nothing: Show in Semantra by default, Show the open note when it was one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await showOnlyVaultItems("imported-vault-abc", { notes: [], folders: [] });
    await showOnlyVaultItems("imported-vault-abc", { notes: [], folders: [] }, { command: "Show the open note" });
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      "Semantra: Show in Semantra did nothing. There was nothing to show.",
      "Semantra: Show the open note did nothing. There was nothing to show.",
    ]);
    warn.mockRestore();
  });

  it("switches every enabled remote query off, and runs one load within the dropped roots", async () => {
    await showOnlyVaultItems("imported-vault-abc", { notes: ["c.md"], folders: ["f"] });
    expect(vi.mocked(setStructuralEnabled).mock.calls).toEqual([["load-vault", false], ["wd-load", false]]);
    const drop = useNamedQueryStore.getState().queries.find((query) => query.id === vaultDropQueryId("imported-vault-abc"))!;
    expect(drop.label).toBe("From Obsidian: 1 note and 1 folder");
    expect(drop.producer).toMatchObject({
      kind: "remote",
      plan: { connectorId: "imported", sourceId: "imported-vault-abc", operation: { kind: "load", within: { roots: ["f", "c.md"] } } },
    });
    expect(runNamedQuery).toHaveBeenCalledOnce();
  });

  it("replaces its own query on the next drop, never stacking", async () => {
    await showOnlyVaultItems("imported-vault-abc", { notes: ["c.md"], folders: [] });
    await showOnlyVaultItems("imported-vault-abc", { notes: [], folders: ["f"] }, { hops: 2, label: "Local view: C, depth 2" });
    const drops = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("vault-drop:"));
    expect(drops).toHaveLength(1);
    expect(drops[0]!.label).toBe("Local view: C, depth 2");
    expect(drops[0]!.producer).toMatchObject({ plan: { operation: { within: { roots: ["f"], hops: 2 } } } });
  });

  describe("one drop at a time, the newest wins", () => {
    const deferred = () => {
      let resolve: () => void = () => undefined;
      const promise = new Promise<void>((done) => (resolve = done));
      return { promise, resolve };
    };

    it("a newer drop aborts the older run, waits for it to end, and only then replaces its query", async () => {
      const first = deferred();
      vi.mocked(runNamedQuery).mockImplementationOnce(async () => (await first.promise, { resultId: "r", count: 0 }));
      const older = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
      const newer = showOnlyVaultItems("imported-vault-abc", { notes: ["b.md"], folders: [] });
      await Promise.resolve();
      expect(signalOf(0)?.aborted).toBe(true);
      expect(removeStructuralQuery).not.toHaveBeenCalled();
      expect(runNamedQuery).toHaveBeenCalledOnce();
      first.resolve();
      await Promise.all([older, newer]);
      expect(runNamedQuery).toHaveBeenCalledTimes(2);
      expect(vi.mocked(removeStructuralQuery).mock.invocationCallOrder[0]!).toBeLessThan(vi.mocked(runNamedQuery).mock.invocationCallOrder[1]!);
      const drops = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("vault-drop:"));
      expect(drops).toHaveLength(1);
      expect(drops[0]!.producer).toMatchObject({ plan: { operation: { within: { roots: ["b.md"] } } } });
    });

    it("an older run that fails after being superseded leaves no error on the newer drop", async () => {
      const first = deferred();
      vi.mocked(runNamedQuery).mockImplementationOnce(async () => {
        await first.promise;
        throw new Error("aborted");
      });
      const older = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
      const newer = showOnlyVaultItems("imported-vault-abc", { notes: ["b.md"], folders: [] });
      first.resolve();
      await Promise.all([older, newer]);
      const { status } = useNamedQueryStore.getState();
      expect(Object.values(status).some((entry) => entry.error !== undefined)).toBe(false);
    });

    it("of three drops at once, the middle one never runs", async () => {
      const first = deferred();
      vi.mocked(runNamedQuery).mockImplementationOnce(async () => (await first.promise, { resultId: "r", count: 0 }));
      const a = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
      const b = showOnlyVaultItems("imported-vault-abc", { notes: ["b.md"], folders: [] });
      const c = showOnlyVaultItems("imported-vault-abc", { notes: ["c.md"], folders: [] });
      first.resolve();
      await Promise.all([a, b, c]);
      expect(runNamedQuery).toHaveBeenCalledTimes(2);
      const roots = vi.mocked(runNamedQuery).mock.calls.map((call) => (call[0].producer as { plan: { operation: { within: { roots: string[] } } } }).plan.operation.within.roots);
      expect(roots).toEqual([["a.md"], ["c.md"]]);
    });

    it("a claim (Show the whole vault) aborts a run in flight, runs its body after it ended, and a later drop makes it no longer current", async () => {
      const first = deferred();
      vi.mocked(runNamedQuery).mockImplementationOnce(async () => (await first.promise, { resultId: "r", count: 0 }));
      const drop = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
      const body = vi.fn(async (_claim: { isCurrent: () => boolean }) => undefined);
      const claimed = withVaultDrop("imported-vault-abc", body);
      await Promise.resolve();
      expect(signalOf(0)?.aborted).toBe(true);
      expect(body).not.toHaveBeenCalled();
      first.resolve();
      await Promise.all([drop, claimed]);
      expect(body).toHaveBeenCalledOnce();
      const { isCurrent } = body.mock.calls[0]![0];
      expect(isCurrent()).toBe(true);
      await showOnlyVaultItems("imported-vault-abc", { notes: ["b.md"], folders: [] });
      expect(isCurrent()).toBe(false);
    });

    it("a drop claimed away while it switched queries off does not run", async () => {
      vi.mocked(setStructuralEnabled).mockImplementationOnce(async () => {
        void withVaultDrop("imported-vault-abc", async () => undefined);
      });
      await showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      expect(runNamedQuery).not.toHaveBeenCalled();
    });
  });

  describe("an older run that never settles does not hold the newer ones", () => {
    const manualClock = () => {
      const timers: { callback: () => void; at: number; live: boolean }[] = [];
      let time = 1_000;
      __setClockForTest({
        now: () => time,
        schedule: (callback, delay) => {
          timers.push({ callback, at: time + delay, live: true });
          return (timers.length - 1) as never;
        },
        cancel: (handle) => {
          const timer = timers[handle as never as number];
          if (timer) timer.live = false;
        },
      });
      return {
        advance: (ms: number) => {
          time += ms;
          for (const timer of timers) if (timer.live && timer.at <= time) {
            timer.live = false;
            timer.callback();
          }
        },
      };
    };
    const neverSettling = () => {
      let settle: (ok: boolean) => void = () => undefined;
      const promise = new Promise<{ resultId: string; count: number }>((resolve, reject) => {
        settle = (ok) => (ok ? resolve({ resultId: "r", count: 0 }) : reject(new Error("late failure")));
      });
      return { promise, settle };
    };

    it("a later drop waits a bounded time, warns, and lands; the stale completion is ignored", async () => {
      const clock = manualClock();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const stalled = neverSettling();
      vi.mocked(runNamedQuery).mockImplementationOnce(() => stalled.promise);
      const older = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
      const newer = showOnlyVaultItems("imported-vault-abc", { notes: ["b.md"], folders: [] });
      await Promise.resolve();
      expect(runNamedQuery).toHaveBeenCalledOnce();
      clock.advance(10_000);
      await newer;
      expect(runNamedQuery).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("did not end"));
      expect(signalOf(0)?.aborted).toBe(true);
      expect(signalOf(1)?.aborted).toBe(false);
      // The stale run ends at last, and fails: nothing of it shows.
      stalled.settle(false);
      await older;
      const { status, queries } = useNamedQueryStore.getState();
      expect(Object.values(status).some((entry) => entry.error !== undefined)).toBe(false);
      const drops = queries.filter((query) => query.id.startsWith("vault-drop:"));
      expect(drops).toHaveLength(1);
      expect(drops[0]!.producer).toMatchObject({ plan: { operation: { within: { roots: ["b.md"] } } } });
      // And the next drop does not wait for it again.
      await showOnlyVaultItems("imported-vault-abc", { notes: ["c.md"], folders: [] });
      expect(runNamedQuery).toHaveBeenCalledTimes(3);
      warn.mockRestore();
    });

    it("a stale run that ends after a timeout does not clear the newer drop's flight", async () => {
      const clock = manualClock();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const stalled = neverSettling();
      const second = neverSettling();
      vi.mocked(runNamedQuery).mockImplementationOnce(() => stalled.promise).mockImplementationOnce(() => second.promise);
      const older = showOnlyVaultItems("imported-vault-abc", { notes: ["a.md"], folders: [] });
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledOnce());
      const newer = showOnlyVaultItems("imported-vault-abc", { notes: ["b.md"], folders: [] });
      await Promise.resolve();
      clock.advance(10_000);
      await vi.waitFor(() => expect(runNamedQuery).toHaveBeenCalledTimes(2));
      stalled.settle(true);
      await older;
      // The newer run is still in flight: a third drop still aborts and waits for it.
      const third = showOnlyVaultItems("imported-vault-abc", { notes: ["c.md"], folders: [] });
      await Promise.resolve();
      expect(signalOf(1)?.aborted).toBe(true);
      second.settle(true);
      await Promise.all([newer, third]);
      expect(runNamedQuery).toHaveBeenCalledTimes(3);
      warn.mockRestore();
    });
  });

  describe("when it cannot act it says why", () => {
    it("warns for no roots", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await showOnlyVaultItems("imported-vault-abc", { notes: [], folders: [] });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("nothing to show"));
      expect(runNamedQuery).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it("warns for a Dataset that is not in the Scene", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await showOnlyVaultItems("imported-vault-gone", { notes: ["a.md"], folders: [] });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("imported-vault-gone"));
      expect(runNamedQuery).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});
