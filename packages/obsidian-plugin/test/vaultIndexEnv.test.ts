import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { claimMarker, emptyVectorIndex, encodeInt8, EMBED_RECIPE, indexPaths, readIndex, saveIndex, serializeVectorIndex, type VectorEntry } from "@semantra/core";
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { adapterIndexFs, joinVaultPath, vaultIndexEnv } from "../src/host/vaultIndexEnv";

import { folderAdapter, there } from "./folderAdapter";

let root = "";
beforeEach(async () => {
  root = await fsp.mkdtemp(join(tmpdir(), "semantra-adapter-"));
  vi.stubGlobal("window", globalThis);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await fsp.rm(root, { recursive: true, force: true });
});

const entry = (seed: number): VectorEntry => {
  const vector = encodeInt8(Float32Array.from({ length: EMBED_RECIPE.dims }, (_, index) => Math.sin(seed + index) / 4));
  return { used: Date.now(), vector, passages: [vector] };
};
const paths = indexPaths("", joinVaultPath);

describe("the index over Obsidian's vault adapter", () => {
  it("names every path from the vault's root", () => {
    expect(paths.dir).toBe(".semantra");
    expect(paths.vectors).toMatch(/^\.semantra\/vectors-.+\.json$/);
  });

  it("saves twice into one file, keeps both, and leaves no temp file behind", async () => {
    const env = vaultIndexEnv(folderAdapter(root));
    expect(await saveIndex(paths, env, "plugin 1", { aaaa: entry(1) })).toEqual({ status: "saved", lost: [] });
    expect(await saveIndex(paths, env, "plugin 1", { bbbb: entry(2) })).toEqual({ status: "saved", lost: [] });
    const read = await readIndex(paths, env);
    expect(read.kind === "ok" && Object.keys(read.index.entries).sort()).toEqual(["aaaa", "bbbb"]);
    expect((await fsp.readdir(join(root, ".semantra"))).sort()).toEqual([".gitignore", paths.vectors.split("/")[1]]);
  });

  it("finds nothing in a vault with no index", async () => {
    expect(await readIndex(paths, vaultIndexEnv(folderAdapter(root)))).toEqual({ kind: "missing" });
  });

  it("reads a file the command line wrote", async () => {
    await fsp.mkdir(join(root, ".semantra"));
    await fsp.writeFile(join(root, paths.vectors), serializeVectorIndex({ ...emptyVectorIndex("cli 1"), entries: { cccc: entry(3) } }));
    const read = await readIndex(paths, vaultIndexEnv(folderAdapter(root)));
    expect(read.kind === "ok" && Object.keys(read.index.entries)).toEqual(["cccc"]);
  });

  it("lets one of two writers hold the marker, beats it, and takes it away again", async () => {
    const env = vaultIndexEnv(folderAdapter(root));
    const first = await claimMarker(paths, env, "plugin 1");
    if (first.status !== "claimed") throw new Error("The first writer did not get the marker.");
    expect((await claimMarker(paths, env, "cli 1")).status).toBe("busy");
    expect(await first.handle.beat(2, 5)).toBe(true);
    expect(JSON.parse(await fsp.readFile(join(root, paths.marker), "utf8"))).toMatchObject({ done: 2, total: 5 });
    await first.handle.release();
    expect(await there(join(root, paths.marker))).toBe(false);
  });
});

describe("making a file only if there is none", () => {
  it("refuses a file that is there, and one another writer wrote at the same moment", async () => {
    const adapter = folderAdapter(root);
    await adapter.write("a", "theirs");
    await expect(adapterIndexFs(adapter).writeFile("a", "mine", { flag: "wx" })).rejects.toMatchObject({ code: "EEXIST" });
    const raced = { ...adapter, write: async (path: string) => adapter.write(path, "theirs") };
    await expect(adapterIndexFs(raced).writeFile("b", "mine", { flag: "wx" })).rejects.toMatchObject({ code: "EEXIST" });
  });
});
