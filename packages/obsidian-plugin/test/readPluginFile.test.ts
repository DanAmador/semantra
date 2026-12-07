// packages/obsidian-plugin/test/readPluginFile.test.ts
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it, vi } from "vitest";

import { createObsidianHost, readPluginFile } from "../src/host/obsidianHost";

const DIR = ".obsidian/plugins/semantra-local";

const fakeVault = (present: Record<string, string>) => ({
  vault: {
    adapter: {
      exists: vi.fn(async (path: string) => path in present),
      readBinary: vi.fn(async (path: string) => new TextEncoder().encode(present[path]).buffer),
    },
  },
});

describe("readPluginFile (ticket 022)", () => {
  it("reads a file from the plugin's own folder through Obsidian's adapter", async () => {
    const app = fakeVault({ [`${DIR}/semantra-embed-worker.js`]: "worker" });
    const bytes = await readPluginFile(app as never, DIR)("semantra-embed-worker.js");
    expect(new TextDecoder().decode(bytes)).toBe("worker");
    expect(app.vault.adapter.readBinary).toHaveBeenCalledWith(`${DIR}/semantra-embed-worker.js`);
  });

  it("rejects, naming the path, when the file is missing", async () => {
    const app = fakeVault({});
    await expect(readPluginFile(app as never, DIR)("ort-wasm-simd-threaded.asyncify.wasm")).rejects.toThrow(
      `${DIR}/ort-wasm-simd-threaded.asyncify.wasm is missing.`,
    );
    expect(app.vault.adapter.readBinary).not.toHaveBeenCalled();
  });

  it("reads plain file names only, never a path out of the folder", async () => {
    const app = fakeVault({ ".obsidian/app.json": "{}" });
    const read = readPluginFile(app as never, DIR);
    for (const name of ["../../app.json", "sub/file.js", ".hidden", ""]) {
      await expect(read(name)).rejects.toThrow("is not a file name");
    }
    expect(app.vault.adapter.exists).not.toHaveBeenCalled();
  });
});

describe("the host's readAsset", () => {
  const app = {
    vault: { ...fakeVault({}).vault, on: () => ({}), getName: () => "V", getFileByPath: () => null },
    metadataCache: { on: () => ({}) },
    workspace: { on: () => ({}), onLayoutReady: () => undefined, getActiveFile: () => null },
  };
  const runtime = { getAllTags: () => [], parseLinktext: (link: string) => ({ path: link, subpath: "" }), isModEvent: () => false as const, normalizePath: (path: string) => path, openUrl: () => undefined };

  it("is offered when the plugin's folder is known, and not otherwise", () => {
    const withDir = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime as never, { pluginDir: DIR });
    const without = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime as never);
    expect(typeof withDir.readAsset).toBe("function");
    expect(without.readAsset).toBeUndefined();
    withDir.dispose();
    without.dispose();
  });

  it("is the public edition's own reader when one is given, whether or not the folder is known", () => {
    const readAsset = async () => new ArrayBuffer(0);
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime as never, { pluginDir: DIR, readAsset });
    expect(host.readAsset).toBe(readAsset);
    host.dispose();
  });

  it("tells the app when the files Similar was missing are fetched (ticket 037), until it stops listening", () => {
    const host = createObsidianHost(app as never, { registerEvent: () => undefined }, runtime as never);
    const heard = vi.fn();
    const stop = host.onAssetsReady!(heard);
    host.emitAssetsReady();
    expect(heard).toHaveBeenCalledOnce();
    stop();
    host.emitAssetsReady();
    expect(heard).toHaveBeenCalledOnce();
    host.dispose();
  });
});

