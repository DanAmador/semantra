import type { VaultIndexSnapshot } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  importVaultBundle: vi.fn(async () => "imported-vault-1"),
  replaceVaultBundle: vi.fn(async () => undefined),
}));
const attached = vi.hoisted(() => new Set<string>(["imported-vault-1"]));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: { has: (id: string) => attached.has(id) } }) },
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: vi.fn((id: string) => (id === "imported-vault-1" ? { id } : undefined)),
}));

import { forgetHostVault, hostVaultDatasetId, onHostVaultReady, presentHostVaultDatasetId, startHostVaultSync } from "./hostVaultSync";

import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { importVaultBundle, replaceVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

const snapshot = (name: string, text = "# Note"): VaultIndexSnapshot => ({
  name,
  notes: [{ path: "a.md", text, modified: 1, size: text.length, refs: [], tags: [] }],
});

describe("startHostVaultSync (plugin spec §8)", () => {
  let vault: ReturnType<typeof createHostValue<VaultIndexSnapshot | null>>;
  let host: HostPort;
  beforeEach(() => {
    vault = createHostValue<VaultIndexSnapshot | null>(null);
    host = { ...browserHost, kind: "obsidian", vault };
  });
  afterEach(() => {
    forgetHostVault();
    vi.clearAllMocks();
  });

  it("imports the first snapshot without revealing a Panel, then re-reads later ones in place", async () => {
    const stop = startHostVaultSync(host);
    vault.set(snapshot("Second Brain"));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    expect(vi.mocked(importVaultBundle).mock.calls[0]![0].vault.name).toBe("Second Brain");
    expect(vi.mocked(importVaultBundle).mock.calls[0]![2]).toEqual({ reveal: false, load: false });
    await vi.waitFor(() => expect(hostVaultDatasetId()).toBe("imported-vault-1"));
    vault.set(snapshot("Second Brain", "# Edited"));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(vi.mocked(replaceVaultBundle).mock.calls[0]![0]).toBe("imported-vault-1");
    stop();
  });

  it("tells a listener when the Dataset first exists, and not on a re-read", async () => {
    const ready = vi.fn();
    const off = onHostVaultReady(ready);
    const stop = startHostVaultSync(host);
    vault.set(snapshot("V"));
    await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
    expect(hostVaultDatasetId()).toBe("imported-vault-1");
    vault.set(snapshot("V", "# Edited"));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(ready).toHaveBeenCalledOnce();
    off();
    stop();
  });

  describe("a listener that comes after the Dataset exists", () => {
    const withDataset = async () => {
      const stop = startHostVaultSync(host);
      vault.set(snapshot("V"));
      await vi.waitFor(() => expect(hostVaultDatasetId()).toBe("imported-vault-1"));
      return stop;
    };

    it("is told on the next microtask, never synchronously", async () => {
      const stop = await withDataset();
      const ready = vi.fn();
      const off = onHostVaultReady(ready);
      expect(ready).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(ready).toHaveBeenCalledOnce();
      off();
      stop();
    });

    it("is not told when it stopped listening first", async () => {
      const stop = await withDataset();
      const ready = vi.fn();
      onHostVaultReady(ready)();
      await Promise.resolve();
      expect(ready).not.toHaveBeenCalled();
      stop();
    });

    it("is not told when the vault was forgotten first", async () => {
      const stop = await withDataset();
      const ready = vi.fn();
      onHostVaultReady(ready);
      forgetHostVault();
      await Promise.resolve();
      expect(ready).not.toHaveBeenCalled();
      stop();
    });

    it("counts a Dataset as present only while it is imported and in the Scene", async () => {
      const stop = await withDataset();
      expect(presentHostVaultDatasetId()).toBe("imported-vault-1");
      attached.delete("imported-vault-1");
      expect(presentHostVaultDatasetId()).toBeNull();
      const ready = vi.fn();
      onHostVaultReady(ready);
      await Promise.resolve();
      expect(ready).not.toHaveBeenCalled();
      attached.add("imported-vault-1");
      stop();
    });

    it("is not told while the Dataset the id names is gone, and is told when the vault is imported again", async () => {
      const stop = await withDataset();
      vi.mocked(getImportedDataset).mockImplementation(() => undefined);
      expect(hostVaultDatasetId()).toBe("imported-vault-1");
      expect(presentHostVaultDatasetId()).toBeNull();
      const ready = vi.fn();
      const off = onHostVaultReady(ready);
      await Promise.resolve();
      expect(ready).not.toHaveBeenCalled();
      vi.mocked(importVaultBundle).mockResolvedValueOnce("imported-vault-2");
      vault.set(snapshot("V", "# Again"));
      await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
      expect(hostVaultDatasetId()).toBe("imported-vault-2");
      vi.mocked(getImportedDataset).mockImplementation(((id: string) => (id === "imported-vault-1" ? { id } : undefined)) as never);
      off();
      stop();
    });
  });

  it("reads a snapshot the host already had when the app mounted", async () => {
    vault.set(snapshot("V"));
    const stop = startHostVaultSync(host);
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    stop();
  });

  it("reads only the newest of the snapshots that arrived while one was being read", async () => {
    let release: () => void = () => undefined;
    vi.mocked(importVaultBundle).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve("imported-vault-1");
        }),
    );
    const stop = startHostVaultSync(host);
    vault.set(snapshot("V", "# One"));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    vault.set(snapshot("V", "# Two"));
    vault.set(snapshot("V", "# Three"));
    release();
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    const bundle = vi.mocked(replaceVaultBundle).mock.calls[0]![1];
    expect(bundle.nodes.find((node) => node.path === "a.md")!.label).toBe("Three");
    stop();
  });

  it("keeps the Dataset as it was when a read fails, and reads the next one", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(importVaultBundle).mockRejectedValueOnce(new Error("boom"));
    const stop = startHostVaultSync(host);
    vault.set(snapshot("V"));
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    vault.set(snapshot("V", "# Again"));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledTimes(2));
    stop();
  });

  it("reads nothing for an update after stop, nor for one that was waiting when it stopped", async () => {
    let release: () => void = () => undefined;
    vi.mocked(importVaultBundle).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve("imported-vault-1");
        }),
    );
    const stop = startHostVaultSync(host);
    vault.set(snapshot("V", "# One"));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    vault.set(snapshot("V", "# Waiting"));
    stop();
    vault.set(snapshot("V", "# After"));
    release();
    await vi.waitFor(() => expect(hostVaultDatasetId()).toBe("imported-vault-1"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(importVaultBundle).toHaveBeenCalledOnce();
    expect(replaceVaultBundle).not.toHaveBeenCalled();
  });

  it("imports once when the view is closed and opened again during the first import", async () => {
    let release: () => void = () => undefined;
    vi.mocked(importVaultBundle).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve("imported-vault-1");
        }),
    );
    const stopFirst = startHostVaultSync(host);
    vault.set(snapshot("V", "# One"));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    stopFirst();
    const stopSecond = startHostVaultSync(host);
    release();
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(importVaultBundle).toHaveBeenCalledOnce();
    expect(vi.mocked(replaceVaultBundle).mock.calls[0]![0]).toBe("imported-vault-1");
    stopSecond();
  });
});
