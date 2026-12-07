// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  claimMarker,
  currentMarker,
  indexPaths,
  readIndex,
  saveIndex,
  type IndexEnv,
  type IndexFs,
} from "../../../../src/graph/vault/embedding/indexStore";
import { encodeInt8 } from "../../../../src/graph/vault/embedding/passages";
import { EMBED_RECIPE } from "../../../../src/graph/vault/embedding/recipe";
import {
  emptyVectorIndex,
  MARKER_STALE_MS,
  mergeDelta,
  serializeVectorIndex,
  type IndexMarker,
  type VectorEntry,
} from "../../../../src/graph/vault/embedding/vectorIndex";

/**
 * The shared store with no disk at all: an in-memory fs that holds the few rules of a real one (a missing file
 * is ENOENT, `wx` refuses an existing file, a rename replaces). The CLI's suite runs the same module on `node:fs`
 * and the plugin's on a temp folder; this one pins that the module only calls what it is handed.
 */
const memoryFs = () => {
  const files = new Map<string, { data: string; mtimeMs: number }>();
  const dirs = new Set<string>();
  let tick = 1_000;
  const missing = (path: string) => Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  const fs: IndexFs = {
    readFile: async (path) => {
      const file = files.get(path);
      if (!file) throw missing(path);
      return file.data;
    },
    writeFile: async (path, data, options) => {
      if (options?.flag === "wx" && files.has(path)) throw Object.assign(new Error(`EEXIST: ${path}`), { code: "EEXIST" });
      tick += 1;
      files.set(path, { data, mtimeMs: tick });
    },
    rename: async (from, to) => {
      const file = files.get(from);
      if (!file) throw missing(from);
      files.delete(from);
      files.set(to, file);
    },
    unlink: async (path) => {
      if (!files.delete(path)) throw missing(path);
    },
    mkdir: async (path) => void dirs.add(path),
    stat: async (path) => {
      const file = files.get(path);
      if (!file) throw missing(path);
      return { size: file.data.length, mtimeMs: file.mtimeMs };
    },
    readdir: async (path) => [...files.keys()].filter((name) => name.startsWith(`${path}/`)).map((name) => name.slice(path.length + 1)),
  };
  return { fs, files, dirs };
};

const NOW = 1_761_590_000_000;
const setup = (overrides: Partial<IndexEnv> = {}) => {
  const disk = memoryFs();
  const clock = { now: NOW };
  const env: IndexEnv = { fs: disk.fs, now: () => clock.now, sleep: async (ms) => void (clock.now += ms), pid: 100, host: "here", isAlive: () => true, ...overrides };
  return { ...disk, env, clock, paths: indexPaths("/vault") };
};
const vectorOf = (seed: number): string => encodeInt8(Float32Array.from({ length: EMBED_RECIPE.dims }, (_, index) => Math.sin(seed + index) / 4));
const entryOf = (seed: number, used = NOW): VectorEntry => ({ used, vector: vectorOf(seed), passages: [vectorOf(seed)] });
const fileText = (entries: Record<string, VectorEntry>) => serializeVectorIndex(mergeDelta(emptyVectorIndex("other 1"), entries, "other 1"));
const markerOf = (overrides: Partial<IndexMarker> = {}): IndexMarker => ({ writer: "other 1", pid: 4242, host: "there", since: NOW, beat: NOW, done: 3, total: 9, ...overrides });

describe("the index store, on a disk it is handed", () => {
  it("names the files under the vault, joined as the caller says (slashes by default)", () => {
    const paths = indexPaths("/vault");
    expect(paths.dir).toBe("/vault/.semantra");
    expect(paths.vectors).toBe(`/vault/.semantra/vectors-${paths.id}.json`);
    expect(paths.file("x")).toBe("/vault/.semantra/x");
    expect(indexPaths("C:\\v", (...parts) => parts.join("\\")).marker).toBe(`C:\\v\\.semantra\\indexing-${paths.id}.json`);
  });

  it("finds nothing where there is no file, and makes no folder to say so", async () => {
    const { env, paths, dirs, files } = setup();
    expect(await readIndex(paths, env)).toEqual({ kind: "missing" });
    expect(dirs.size).toBe(0);
    expect(files.size).toBe(0);
  });

  it("makes the folder and its one-line .gitignore on the first save, and keeps a field it does not know", async () => {
    const { env, paths, files } = setup();
    expect(await saveIndex(paths, env, "cli 0.1.0", { aaaa: entryOf(1) })).toEqual({ status: "saved", lost: [] });
    expect(files.get(`${paths.dir}/.gitignore`)?.data).toBe("*\n");
    const text = files.get(paths.vectors)!.data;
    files.set(paths.vectors, { data: JSON.stringify({ ...JSON.parse(text), later: { kept: true } }), mtimeMs: 5 });
    await saveIndex(paths, env, "plugin 0.1.0", { bbbb: entryOf(2) });
    const saved = JSON.parse(files.get(paths.vectors)!.data) as { later: unknown; writer: string; entries: object };
    expect(Object.keys(saved.entries).sort()).toEqual(["aaaa", "bbbb"]);
    expect(saved.later).toEqual({ kept: true });
    expect(saved.writer).toBe("plugin 0.1.0");
    expect([...files.keys()].filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("retries a torn file and reads it once it is whole, and sets a file that stays torn aside as corrupt", async () => {
    const torn = setup();
    const whole = fileText({ aaaa: entryOf(1) });
    torn.files.set(torn.paths.vectors, { data: whole.slice(0, 80), mtimeMs: 1 });
    let sleeps = 0;
    const env: IndexEnv = {
      ...torn.env,
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 2) torn.files.set(torn.paths.vectors, { data: whole, mtimeMs: 2 });
      },
    };
    expect((await readIndex(torn.paths, env)).kind).toBe("ok");
    expect(sleeps).toBe(2);

    const corrupt = setup();
    corrupt.files.set(corrupt.paths.vectors, { data: '{"format":1,"recipe":{', mtimeMs: 1 });
    expect(await readIndex(corrupt.paths, corrupt.env)).toEqual({ kind: "missing", corrupt: true });
    expect(corrupt.files.has(corrupt.paths.vectors)).toBe(false);
    expect(corrupt.files.get(`${corrupt.paths.vectors}.corrupt`)?.data).toBe('{"format":1,"recipe":{');
  });

  it("calls a torn file busy, and leaves it, when its size moved meanwhile: someone is writing it", async () => {
    const { env, paths, files } = setup();
    files.set(paths.vectors, { data: '{"format":1,', mtimeMs: 1 });
    const writing = { ...env, sleep: async () => void files.set(paths.vectors, { data: `${files.get(paths.vectors)!.data}"x":1,`, mtimeMs: 2 }) };
    expect(await readIndex(paths, writing)).toEqual({ kind: "busy" });
    expect(files.has(`${paths.vectors}.corrupt`)).toBe(false);
  });

  it("calls a torn file busy when another file took its place with the same size and time: a rename changes the inode", async () => {
    const { env, paths, files } = setup();
    files.set(paths.vectors, { data: '{"format":1,', mtimeMs: 1 });
    let inode = 1;
    // A coarse-time filesystem: the replacement has the old size and time, and only its inode says it is another file.
    const replaced: IndexEnv = { ...env, fs: { ...env.fs, stat: async (path) => ({ ...(await env.fs.stat(path)), ino: inode++ }) } };
    expect(await readIndex(paths, replaced)).toEqual({ kind: "busy" });
    expect(files.has(`${paths.vectors}.corrupt`)).toBe(false);
    expect(files.has(paths.vectors)).toBe(true);
  });

  it("gives every save its own temp file, so two saves with one writer name and one process never write the same one", async () => {
    const { env, paths, files } = setup();
    const temps: string[] = [];
    const watching: IndexEnv = {
      ...env,
      fs: {
        ...env.fs,
        writeFile: async (path, data, options) => {
          if (path.endsWith(".tmp")) temps.push(path);
          await env.fs.writeFile(path, data, options);
        },
      },
    };
    // Two copies of one plugin in one Obsidian process (or one reloaded mid-save): same writer, same pid.
    const results = await Promise.all([
      saveIndex(paths, watching, "semantra-local 0.1.0", { aaaa: entryOf(1) }),
      saveIndex(paths, watching, "semantra-local 0.1.0", { bbbb: entryOf(2) }),
    ]);
    expect(results.map((result) => result.status)).toEqual(["saved", "saved"]);
    // A lost race makes a save write again (the read-back's three tries), so there are at least two temp files, all of them apart.
    expect(temps.length).toBeGreaterThanOrEqual(2);
    expect(new Set(temps).size).toBe(temps.length);
    // The writer's first word names the file, so the two editions (another manifest id each) differ from the first character.
    for (const temp of temps) expect(temp.startsWith(`${paths.vectors}.semantra-local-100-`)).toBe(true);
    expect([...files.keys()].filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("retries a rename the disk refuses for a moment, and gives the checkpoint up after about a second", async () => {
    const { env, paths, files } = setup();
    let refusals = 2;
    const flaky: IndexFs = {
      ...env.fs,
      rename: async (from, to) => {
        if (to === paths.vectors && refusals > 0) {
          refusals -= 1;
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        }
        return env.fs.rename(from, to);
      },
    };
    expect(await saveIndex(paths, { ...env, fs: flaky }, "cli 0.1.0", { aaaa: entryOf(1) })).toEqual({ status: "saved", lost: [] });
    refusals = Number.POSITIVE_INFINITY;
    expect(await saveIndex(paths, { ...env, fs: flaky }, "cli 0.1.0", { bbbb: entryOf(2) })).toEqual({ status: "skipped", why: "rename" });
    expect([...files.keys()].filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("reads the file back and saves again when another writer's rename took its entries", async () => {
    const { env, paths, files } = setup();
    files.set(paths.vectors, { data: fileText({ base: entryOf(1) }), mtimeMs: 1 });
    let overwritten = false;
    const racing: IndexFs = {
      ...env.fs,
      rename: async (from, to) => {
        await env.fs.rename(from, to);
        if (to === paths.vectors && !overwritten) {
          overwritten = true;
          files.set(paths.vectors, { data: fileText({ base: entryOf(1), fromB: entryOf(3) }), mtimeMs: 9 });
        }
      },
    };
    expect(await saveIndex(paths, { ...env, fs: racing }, "cli 0.1.0", { fromA: entryOf(2) })).toEqual({ status: "saved", lost: [] });
    expect(Object.keys((JSON.parse(files.get(paths.vectors)!.data) as { entries: object }).entries).sort()).toEqual(["base", "fromA", "fromB"]);
  });

  it("does not write over a file of a newer format", async () => {
    const { env, paths, files } = setup();
    const newer = JSON.stringify({ format: 2, recipe: {}, shards: [] });
    files.set(paths.vectors, { data: newer, mtimeMs: 1 });
    expect(await saveIndex(paths, env, "cli 0.1.0", { aaaa: entryOf(1) })).toEqual({ status: "skipped", why: "foreign" });
    expect(files.get(paths.vectors)!.data).toBe(newer);
  });

  it("makes the marker with wx, so of two writers that start together only one gets it", async () => {
    const { env, paths } = setup();
    const claims = await Promise.all([claimMarker(paths, { ...env, pid: 1 }, "cli a"), claimMarker(paths, { ...env, pid: 2 }, "cli b")]);
    expect(claims.map((claim) => claim.status).sort()).toEqual(["busy", "claimed"]);
  });

  it("answers busy to a fresh marker, takes a stale one over, and treats a dead process on this machine as stale at once", async () => {
    const fresh = setup();
    fresh.files.set(fresh.paths.marker, { data: JSON.stringify(markerOf({ beat: NOW - 10_000 })), mtimeMs: 1 });
    const busy = await claimMarker(fresh.paths, fresh.env, "plugin 0.1.0");
    expect(busy).toMatchObject({ status: "busy", marker: { writer: "other 1", done: 3, total: 9 } });
    expect(await currentMarker(fresh.paths, fresh.env)).toMatchObject({ done: 3 });

    const stale = setup();
    stale.files.set(stale.paths.marker, { data: JSON.stringify(markerOf({ beat: NOW - MARKER_STALE_MS - 1 })), mtimeMs: 1 });
    expect(await currentMarker(stale.paths, stale.env)).toBeNull();
    const taken = await claimMarker(stale.paths, stale.env, "plugin 0.1.0");
    expect(taken.status).toBe("claimed");
    expect(JSON.parse(stale.files.get(stale.paths.marker)!.data)).toMatchObject({ writer: "plugin 0.1.0", pid: 100 });

    const dead = setup({ isAlive: () => false });
    dead.files.set(dead.paths.marker, { data: JSON.stringify(markerOf({ host: "here", beat: NOW })), mtimeMs: 1 });
    expect(await currentMarker(dead.paths, dead.env)).toBeNull();
  });

  it("tells its own marker by its whole identity, never by the process: a second copy in the same process is another writer", async () => {
    const { env, paths, files } = setup();
    const claim = await claimMarker(paths, env, "semantra-local 0.1.0");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    const mine = JSON.parse(files.get(paths.marker)!.data) as IndexMarker;
    expect(claim.handle.owns(mine)).toBe(true);
    expect(claim.handle.owns({ ...mine, beat: mine.beat + 9_000, done: 4, total: 9 })).toBe(true);
    // Same machine and process: the other edition, another claim of the same writer (a reload), another machine.
    expect(claim.handle.owns({ ...mine, writer: "semantra 0.1.0" })).toBe(false);
    expect(claim.handle.owns({ ...mine, since: mine.since + 1 })).toBe(false);
    expect(claim.handle.owns({ ...mine, host: "there" })).toBe(false);
    expect(claim.handle.owns({ ...mine, pid: 101 })).toBe(false);
    // The second copy, in the same process, is told busy by the first one's fresh marker.
    const second = await claimMarker(paths, env, "semantra 0.1.0");
    expect(second).toMatchObject({ status: "busy", marker: { writer: "semantra-local 0.1.0", pid: 100 } });
  });

  it("beats its own marker, and removes only its own on release", async () => {
    const { env, paths, files, clock } = setup();
    const claim = await claimMarker(paths, env, "plugin 0.1.0");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    clock.now += 5_000;
    expect(await claim.handle.beat(4, 10)).toBe(true);
    expect(JSON.parse(files.get(paths.marker)!.data)).toMatchObject({ done: 4, total: 10, beat: NOW + 5_000 });
    await claim.handle.release();
    expect(files.has(paths.marker)).toBe(false);

    // A marker that is now someone else's is not removed.
    const mine = await claimMarker(paths, env, "plugin 0.1.0");
    if (mine.status !== "claimed") throw new Error("expected a claim");
    files.set(paths.marker, { data: JSON.stringify(markerOf({ beat: clock.now })), mtimeMs: 7 });
    await mine.handle.release();
    expect(files.has(paths.marker)).toBe(true);
  });
});

describe("the sweep a save ends with (review of 031)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const names = (files: Map<string, unknown>, dir: string) => [...files.keys()].filter((name) => name.startsWith(`${dir}/`)).map((name) => name.slice(dir.length + 1)).sort();

  /** A save over a folder holding `leftovers`, each `[name, text, age in ms]`; what is left of them afterwards. */
  const sweepOf = async (leftovers: [string, string, number][]) => {
    const { env, paths, files } = setup();
    for (const [name, data, age] of leftovers) files.set(paths.file(name), { data, mtimeMs: NOW - age });
    await saveIndex(paths, env, "plugin 0.1.0", { aaaa: entryOf(1) });
    return { kept: names(files, paths.dir), paths };
  };
  const marker = (beatAge: number) => JSON.stringify(markerOf({ beat: NOW - beatAge }));

  it("clears a .corrupt file once it is 30 days old, whichever recipe it was set aside from", async () => {
    const { paths } = setup();
    const { kept } = await sweepOf([
      ["vectors-deadbeef.json.corrupt", "{", 31 * DAY],
      ["vectors-cafebabe.json.corrupt", "{", 10 * DAY],
      [`vectors-${paths.id}.json.corrupt`, "{", 31 * DAY],
    ]);
    expect(kept).toEqual([".gitignore", "vectors-cafebabe.json.corrupt", `vectors-${paths.id}.json`].sort());
  });

  it("clears a marker of another recipe whose last beat is older than a minute, and keeps one beating", async () => {
    const { kept } = await sweepOf([
      ["indexing-deadbeef.json", marker(MARKER_STALE_MS + 1), 5 * DAY],
      ["indexing-cafebabe.json", marker(1_000), 1_000],
    ]);
    expect(kept).not.toContain("indexing-deadbeef.json");
    expect(kept).toContain("indexing-cafebabe.json");
  });

  it("clears a marker of another recipe that will not parse once its file is a minute old, and keeps a young one", async () => {
    const { kept } = await sweepOf([
      ["indexing-deadbeef.json", "{", MARKER_STALE_MS + 1],
      ["indexing-cafebabe.json", "{", 1_000],
    ]);
    expect(kept).not.toContain("indexing-deadbeef.json");
    expect(kept).toContain("indexing-cafebabe.json");
  });

  it("clears the .stale- file a marker takeover left once it is a day old, and keeps a recent one", async () => {
    const { paths } = setup();
    const { kept } = await sweepOf([
      [`${"indexing-deadbeef.json"}.stale-4242-1761590000000`, marker(0), 2 * DAY],
      [`indexing-${paths.id}.json.stale-4242-1761590000001`, marker(0), 2 * DAY],
      ["indexing-cafebabe.json.stale-4242-1761590000002", marker(0), 60_000],
    ]);
    expect(kept).toEqual([".gitignore", "indexing-cafebabe.json.stale-4242-1761590000002", `vectors-${paths.id}.json`].sort());
  });

  it("never clears the recipe's own file or marker, and leaves a file it did not make", async () => {
    const { env, paths, files } = setup();
    const claim = await claimMarker(paths, env, "plugin 0.1.0");
    expect(claim.status).toBe("claimed");
    files.set(paths.file("notes.corrupt"), { data: "x", mtimeMs: NOW - 90 * DAY });
    files.set(paths.file("indexing-nothex.json"), { data: "{", mtimeMs: NOW - 90 * DAY });
    files.set(paths.vectors, { data: fileText({ bbbb: entryOf(2) }), mtimeMs: NOW - 90 * DAY });
    await saveIndex(paths, env, "plugin 0.1.0", { aaaa: entryOf(1) });
    expect(names(files, paths.dir)).toEqual(
      [".gitignore", "indexing-nothex.json", `indexing-${paths.id}.json`, "notes.corrupt", `vectors-${paths.id}.json`].sort(),
    );
  });
});
