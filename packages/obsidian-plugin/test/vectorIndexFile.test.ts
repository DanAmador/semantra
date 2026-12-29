// packages/obsidian-plugin/test/vectorIndexFile.test.ts
import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  emptyVectorIndex,
  encodeInt8,
  EMBED_RECIPE,
  ENTRY_MAX_AGE_MS,
  indexPaths,
  MARKER_STALE_MS,
  mergeDelta,
  serializeVectorIndex,
  type IndexEnv,
  type IndexFs,
  type IndexMarker,
  type VectorEntry,
} from "@semantra/core";
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, describe, expect, it, vi } from "vitest";

import { vaultIndexEnv, type IndexAdapter } from "../src/host/vaultIndexEnv";
import { createVectorIndexFile, vaultRoot, type VectorIndexFile, type VectorIndexFileOptions } from "../src/host/vectorIndexFile";

const made: string[] = [];
const tempVault = async (): Promise<string> => {
  const dir = await fsp.mkdtemp(join(tmpdir(), "semantra-plugin-index-"));
  made.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  vi.restoreAllMocks();
});

/** The plugin's own clock and process, over Node's files: these tests hold the index's rules (the adapter's are in vaultIndexEnv.test.ts). */
const nodeIndexEnv = (): IndexEnv => ({ ...vaultIndexEnv({} as IndexAdapter), fs: fsp });

const DAY = 24 * 60 * 60 * 1000;
const exists = (path: string) => fsp.stat(path).then(() => true, () => false);
const vectorOf = (seed: number): string => encodeInt8(Float32Array.from({ length: EMBED_RECIPE.dims }, (_, index) => Math.sin(seed + index) / 4));
const entryOf = (seed: number, used = Date.now()): VectorEntry => ({ used, vector: vectorOf(seed), passages: [vectorOf(seed), vectorOf(seed + 100)] });
const fileText = (entries: Record<string, VectorEntry>, extra: Record<string, unknown> = {}) =>
  serializeVectorIndex({ ...mergeDelta(emptyVectorIndex("cli 0.1.0"), entries, "cli 0.1.0"), ...extra });

/** Node's fs with a clock the test moves and no waiting, a machine that is not the CLI's, and every process alive. */
const testEnv = (overrides: Partial<IndexEnv> = {}): IndexEnv & { clock: { now: number } } => {
  const clock = { now: Date.now() };
  return { ...nodeIndexEnv(), host: "this-host", pid: 100, isAlive: () => true, now: () => clock.now, sleep: async (ms) => void (clock.now += ms), ...overrides, clock } as IndexEnv & { clock: { now: number } };
};

/** The adapter over a temp vault, and a manual poll: `tick()` is one turn of the 3 second poll. */
const open = async (root: string, overrides: Partial<VectorIndexFileOptions> = {}, env: IndexEnv = testEnv()) => {
  let tickNow: (() => Promise<void>) | null = null;
  const stopped = vi.fn();
  const file = createVectorIndexFile({
    root,
    env,
    writer: "plugin 0.1.0",
    every: (tick) => {
      tickNow = tick;
      return stopped;
    },
    ...overrides,
  });
  return {
    file,
    env,
    paths: indexPaths(root),
    stopped,
    /** One poll, run to its end. */
    tick: async () => {
      await tickNow!();
    },
  };
};

const markerOf = (overrides: Partial<IndexMarker> = {}): IndexMarker => ({ writer: "cli 0.1.0", pid: 4242, host: "other-host", since: Date.now(), beat: Date.now(), done: 3, total: 9, ...overrides });
const putMarker = async (paths: ReturnType<typeof indexPaths>, marker: IndexMarker) => {
  await fsp.mkdir(paths.dir, { recursive: true });
  await fsp.writeFile(paths.marker, JSON.stringify(marker));
};

describe("reading the shared index", () => {
  it("finds nothing where Similar never ran, and makes no folder to say so", async () => {
    const { file, paths } = await open(await tempVault());
    expect(await file.read()).toEqual({ kind: "missing" });
    expect(await file.others()).toBeNull();
    expect(await exists(paths.dir)).toBe(false);
  });

  it("reads a CLI-built file, and parses it again only when its size or time moved", async () => {
    const root = await tempVault();
    const { file, paths } = await open(root);
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, fileText({ aaaa: entryOf(1) }));
    const reads = vi.spyOn(fsp, "readFile");
    const first = await file.read();
    expect(first.kind === "ok" && Object.keys(first.index.entries)).toEqual(["aaaa"]);
    const again = await file.read();
    expect(again.kind === "ok" && again.index).toBe(first.kind === "ok" && first.index);
    expect(reads.mock.calls.filter(([path]) => path === paths.vectors)).toHaveLength(1);

    await fsp.writeFile(paths.vectors, fileText({ aaaa: entryOf(1), bbbb: entryOf(2) }));
    const changed = await file.read();
    expect(changed.kind === "ok" && Object.keys(changed.index.entries).sort()).toEqual(["aaaa", "bbbb"]);
    expect(reads.mock.calls.filter(([path]) => path === paths.vectors)).toHaveLength(2);
  });

  it("retries a torn file and reads it once it is whole", async () => {
    const root = await tempVault();
    const paths = indexPaths(root);
    await fsp.mkdir(paths.dir);
    const whole = fileText({ aaaa: entryOf(1) });
    await fsp.writeFile(paths.vectors, whole.slice(0, 100));
    let sleeps = 0;
    const { file } = await open(root, {}, testEnv({
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 2) await fsp.writeFile(paths.vectors, whole);
      },
    }));
    const read = await file.read();
    expect(read.kind === "ok" && Object.keys(read.index.entries)).toEqual(["aaaa"]);
    expect(sleeps).toBe(2);
  });

  it("sets a file that stays torn and unchanged aside as corrupt, and starts clean", async () => {
    const { file, paths } = await open(await tempVault());
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, '{"format":1,"recipe":{');
    expect(await file.read()).toEqual({ kind: "missing" });
    expect(await exists(paths.vectors)).toBe(false);
    expect(await fsp.readFile(`${paths.vectors}.corrupt`, "utf8")).toBe('{"format":1,"recipe":{');
    // The next save writes a fresh file beside the set-aside one.
    expect(await file.save({ aaaa: entryOf(1) })).toEqual({ status: "saved", lost: [] });
    expect(await exists(`${paths.vectors}.corrupt`)).toBe(true);
  });

  it("calls a file that is being written busy and leaves it, without overwriting", async () => {
    const root = await tempVault();
    const paths = indexPaths(root);
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, '{"format":1,');
    const { file } = await open(root, {}, testEnv({ sleep: async () => void (await fsp.appendFile(paths.vectors, '"x":1,')) }));
    expect(await file.read()).toEqual({ kind: "unavailable", why: "busy" });
    expect(await file.save({ aaaa: entryOf(1) })).toEqual({ status: "skipped", why: "busy" });
    expect(await exists(`${paths.vectors}.corrupt`)).toBe(false);
  });

  it("refuses a newer format and another recipe's header, and writes over neither", async () => {
    const { file, paths } = await open(await tempVault());
    await fsp.mkdir(paths.dir);
    const newer = fileText({ aaaa: entryOf(1) }, { format: 2 });
    await fsp.writeFile(paths.vectors, newer);
    expect(await file.read()).toEqual({ kind: "unavailable", why: "foreign" });
    expect(await file.save({ bbbb: entryOf(2) })).toEqual({ status: "skipped", why: "foreign" });
    expect(await fsp.readFile(paths.vectors, "utf8")).toBe(newer);
  });
});

describe("saving to the shared index", () => {
  it("makes the folder and its one-line .gitignore on the first save, leaves no temp file, and names the writer", async () => {
    const { file, paths } = await open(await tempVault());
    expect(await file.save({ aaaa: entryOf(1) })).toEqual({ status: "saved", lost: [] });
    expect(await fsp.readFile(`${paths.dir}/.gitignore`, "utf8")).toBe("*\n");
    expect((await fsp.readdir(paths.dir)).sort()).toEqual([".gitignore", `vectors-${paths.id}.json`]);
    const saved = JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { writer: string; entries: Record<string, VectorEntry> };
    expect(saved.writer).toBe("plugin 0.1.0");
    expect(saved.entries.aaaa!.passages).toHaveLength(2);
  });

  it("adds to what the CLI left, prunes what nobody used for 30 days, and keeps the fields it does not know", async () => {
    const root = await tempVault();
    const env = testEnv();
    const { file, paths } = await open(root, {}, env);
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, fileText({ theirs: entryOf(1, env.clock.now), old: entryOf(2, env.clock.now - ENTRY_MAX_AGE_MS - 1) }, { later: { kept: true } }));
    await file.save({ mine: entryOf(3, env.clock.now) });
    const saved = JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { later: unknown; entries: object };
    expect(Object.keys(saved.entries).sort()).toEqual(["mine", "theirs"]);
    expect(saved.later).toEqual({ kept: true });
  });

  it("reads the file back and saves again when the CLI's rename took its entries", async () => {
    const root = await tempVault();
    const real = testEnv();
    const paths = indexPaths(root);
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, fileText({ base: entryOf(1) }));
    const bTemp = `${paths.vectors}.cli-9999.tmp`;
    await fsp.writeFile(bTemp, fileText({ base: entryOf(1), fromCli: entryOf(3) }));
    let overwritten = false;
    const racing: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        await real.fs.rename(from, to);
        if (to === paths.vectors && !overwritten) {
          overwritten = true;
          await real.fs.rename(bTemp, paths.vectors);
        }
      },
    };
    const { file } = await open(root, {}, { ...real, fs: racing });
    expect(await file.save({ fromPlugin: entryOf(2) })).toEqual({ status: "saved", lost: [] });
    expect(overwritten).toBe(true);
    expect(Object.keys((JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { entries: object }).entries).sort()).toEqual(["base", "fromCli", "fromPlugin"]);
  });

  it("never corrupts the file when two writers save at once, and a loss the read-back missed is made good by the next save", async () => {
    // There is no lock (ticket 026, R12): of two saves that start together, a read-back that runs before the other's
    // rename cannot see the loss. The entries are facts about texts, so the cost is a re-embed on the next pass, never a wrong vector.
    const root = await tempVault();
    const a = await open(root, {}, testEnv({ pid: 1 }));
    const b = await open(root, { writer: "cli 0.1.0" }, testEnv({ pid: 2 }));
    const bunch = (from: number) => Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`d${from + index}`, entryOf(from + index)]));
    const results = await Promise.all([a.file.save(bunch(0)), b.file.save(bunch(100))]);
    expect(results.map((result) => result.status)).toEqual(["saved", "saved"]);
    const final = await a.file.read();
    expect(final.kind).toBe("ok");
    expect(Object.keys(final.kind === "ok" ? final.index.entries : {}).length).toBeGreaterThanOrEqual(12);
    expect((await fsp.readdir(a.paths.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    // The next pass of each writer finds its notes missing and saves them again: the union.
    await a.file.save(bunch(0));
    await b.file.save(bunch(100));
    const healed = await a.file.read();
    expect(healed.kind === "ok" && Object.keys(healed.index.entries)).toHaveLength(24);
  });

  it("runs this process's saves one after another, so a checkpoint and a touch never write each other's temp file", async () => {
    const { file, paths } = await open(await tempVault());
    const results = await Promise.all([file.save({ aaaa: entryOf(1) }), file.save({ bbbb: entryOf(2) }), file.save({ cccc: entryOf(3) })]);
    expect(results).toEqual([
      { status: "saved", lost: [] },
      { status: "saved", lost: [] },
      { status: "saved", lost: [] },
    ]);
    const read = await file.read();
    expect(read.kind === "ok" && Object.keys(read.index.entries).sort()).toEqual(["aaaa", "bbbb", "cccc"]);
    expect((await fsp.readdir(paths.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("answers a save that failed with the failure, and goes on to the next", async () => {
    const root = await tempVault();
    const real = testEnv();
    let refuse = true;
    const full: IndexFs = {
      ...real.fs,
      writeFile: async (path, data, options) => {
        if (refuse && path.endsWith(".tmp")) {
          // The disk is full for this one write only.
          refuse = false;
          throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
        }
        return real.fs.writeFile(path, data, options);
      },
    };
    const { file } = await open(root, {}, { ...real, fs: full });
    const failing = file.save({ aaaa: entryOf(1) });
    const next = file.save({ bbbb: entryOf(2) });
    await expect(failing).rejects.toThrow("no space");
    await expect(next).resolves.toEqual({ status: "saved", lost: [] });
  });

  it("retries a rename that Windows refuses for a moment, and gives the checkpoint up after about a second", async () => {
    const root = await tempVault();
    const real = testEnv();
    const paths = indexPaths(root);
    let refusals = 2;
    const flaky: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        if (to === paths.vectors && refusals > 0) {
          refusals -= 1;
          throw Object.assign(new Error("busy"), { code: "EPERM" });
        }
        return real.fs.rename(from, to);
      },
    };
    const { file } = await open(root, {}, { ...real, fs: flaky });
    expect(await file.save({ aaaa: entryOf(1) })).toEqual({ status: "saved", lost: [] });
    refusals = Number.POSITIVE_INFINITY;
    expect(await file.save({ bbbb: entryOf(2) })).toEqual({ status: "skipped", why: "rename" });
    expect((await fsp.readdir(paths.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});

describe("the marker", () => {
  it("is claimed with wx by one of two writers, beaten, and removed only by the one that made it", async () => {
    const root = await tempVault();
    const a = await open(root, {}, testEnv({ pid: 1 }));
    const b = await open(root, {}, testEnv({ pid: 2 }));
    const claims = await Promise.all([a.file.claim(), b.file.claim()]);
    expect(claims.map((claim) => claim.status).sort()).toEqual(["busy", "claimed"]);
    const [holder, other] = claims[0]!.status === "claimed" ? [a, b] : [b, a];
    await holder.file.beat(4, 10);
    expect(JSON.parse(await fsp.readFile(a.paths.marker, "utf8"))).toMatchObject({ done: 4, total: 10, writer: "plugin 0.1.0" });
    // The holder does not see its own marker as "others"; the other writer does.
    expect(await holder.file.others()).toBeNull();
    expect(await other.file.others()).toMatchObject({ done: 4, total: 10 });
    await other.file.release();
    expect(await exists(a.paths.marker)).toBe(true);
    await holder.file.release();
    expect(await exists(a.paths.marker)).toBe(false);
    expect(await other.file.others()).toBeNull();
  });

  it("answers busy to the CLI's fresh marker, with how far it is", async () => {
    const { file, paths } = await open(await tempVault());
    await putMarker(paths, markerOf({ done: 120, total: 500 }));
    expect(await file.others()).toMatchObject({ writer: "cli 0.1.0", done: 120, total: 500 });
    expect(await file.claim()).toMatchObject({ status: "busy", marker: { done: 120 } });
  });

  it("takes a stale marker over, with only one of two writers getting it, and counts a dead process on this machine as stale at once", async () => {
    const root = await tempVault();
    const paths = indexPaths(root);
    const env = testEnv();
    await putMarker(paths, markerOf({ beat: env.clock.now - MARKER_STALE_MS - 1 }));
    const a = await open(root, {}, { ...env, pid: 1 });
    const b = await open(root, {}, { ...env, pid: 2 });
    expect(await a.file.others()).toBeNull();
    const claims = await Promise.all([a.file.claim(), b.file.claim()]);
    expect(claims.map((claim) => claim.status).sort()).toEqual(["busy", "claimed"]);

    const dead = await tempVault();
    await putMarker(indexPaths(dead), markerOf({ host: "this-host", beat: env.clock.now }));
    const gone = await open(dead, {}, testEnv({ isAlive: () => false }));
    expect(await gone.file.others()).toBeNull();
    expect((await gone.file.claim()).status).toBe("claimed");
  });
});

describe("the gate while Similar is off (the public edition, ticket 037)", () => {
  it("finds nothing, saves nothing, claims nothing and makes no folder, even beside a file the CLI built", async () => {
    const root = await tempVault();
    let on = false;
    const { file, paths } = await open(root, { enabled: () => on });
    expect(await file.read()).toEqual({ kind: "missing" });
    expect(await file.save({ aaaa: entryOf(1) })).toEqual({ status: "skipped", why: "off" });
    expect(await file.claim()).toEqual({ status: "busy", marker: null });
    await file.beat(1, 2);
    await file.release();
    expect(await file.others()).toBeNull();
    expect(await exists(paths.dir)).toBe(false);

    // A "no" does not hide an index the CLI made: reads are off, nothing is deleted.
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, fileText({ aaaa: entryOf(1) }));
    expect(await file.read()).toEqual({ kind: "missing" });
    // A yes (or "ask": the gate is "not off") opens it all.
    on = true;
    expect((await file.read()).kind).toBe("ok");
    expect(await file.save({ bbbb: entryOf(2) })).toEqual({ status: "saved", lost: [] });
    expect((await file.claim()).status).toBe("claimed");
    await file.release();
  });

  it("makes no folder when it is turned on and nothing is saved or claimed", async () => {
    const root = await tempVault();
    const { file, paths } = await open(root, { enabled: () => true });
    await file.read();
    await file.others();
    expect(await exists(paths.dir)).toBe(false);
  });
});

describe("watching the index folder", () => {
  it("tells the app when the CLI saves, and does not tell it about our own saves", async () => {
    const root = await tempVault();
    const { file, paths, tick } = await open(root);
    await file.save({ aaaa: entryOf(1) });
    const heard: unknown[] = [];
    file.watch((change) => heard.push(change));
    await file.read();
    await tick();
    expect(heard).toEqual([]);

    // Our own save: not a change.
    await file.save({ bbbb: entryOf(2) });
    await tick();
    expect(heard).toEqual([]);

    // The CLI's: a change, and the next read finds its entry.
    await fsp.writeFile(paths.vectors, fileText({ aaaa: entryOf(1), bbbb: entryOf(2), cccc: entryOf(3) }));
    await tick();
    expect(heard).toEqual([{ file: true, others: null }]);
    const read = await file.read();
    expect(read.kind === "ok" && Object.keys(read.index.entries)).toContain("cccc");
    await tick();
    expect(heard).toHaveLength(1);
  });

  it("tells the app when the CLI's marker comes, moves and clears", async () => {
    const { file, paths, tick } = await open(await tempVault());
    const heard: { file: boolean; others: IndexMarker | null }[] = [];
    file.watch((change) => heard.push(change));
    await tick();
    expect(heard).toEqual([]);

    await putMarker(paths, markerOf({ done: 1, total: 5 }));
    await tick();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ file: false, others: { done: 1, total: 5 } });

    await putMarker(paths, markerOf({ done: 2, total: 5 }));
    await tick();
    expect(heard.at(-1)).toMatchObject({ file: false, others: { done: 2 } });
    await tick();
    expect(heard).toHaveLength(2);

    await fsp.rm(paths.marker);
    await tick();
    expect(heard.at(-1)).toEqual({ file: false, others: null });
  });

  it("does not tell the app about its own marker's beats", async () => {
    const { file, tick } = await open(await tempVault());
    const heard: unknown[] = [];
    file.watch((change) => heard.push(change));
    await tick();
    await file.claim();
    await file.beat(1, 5);
    await tick();
    await file.beat(2, 5);
    await tick();
    expect(heard).toEqual([]);
    await file.release();
  });

  it("polls only while someone listens, and a listener that went is not called", async () => {
    const { file, paths, tick, stopped } = await open(await tempVault());
    expect(stopped).not.toHaveBeenCalled();
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = file.watch(first);
    const stopSecond = file.watch(second);
    await tick();
    stopFirst();
    expect(stopped).not.toHaveBeenCalled();
    await putMarker(paths, markerOf());
    await tick();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    stopSecond();
    expect(stopped).toHaveBeenCalledOnce();
  });

  it("ends the poll and removes its own marker when the plugin unloads", async () => {
    const { file, paths, stopped } = await open(await tempVault());
    file.watch(() => undefined);
    await file.claim();
    expect(await exists(paths.marker)).toBe(true);
    (file as VectorIndexFile).dispose();
    expect(stopped).toHaveBeenCalledOnce();
    await vi.waitFor(async () => expect(await exists(paths.marker)).toBe(false));
  });

  it("says nothing while Similar is off", async () => {
    const { file, paths, tick } = await open(await tempVault(), { enabled: () => false });
    const heard = vi.fn();
    file.watch(heard);
    await tick();
    await fsp.mkdir(paths.dir);
    await putMarker(paths, markerOf());
    await tick();
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("the poll and our own save, and a replacement the clock cannot tell apart (review of 031)", () => {
  it("does not tell the app about our own save when the poll lands while the save reads its file back", async () => {
    const root = await tempVault();
    const paths = indexPaths(root);
    const real = testEnv();
    let armed = false;
    let renamed = false;
    const hook = { tick: async (): Promise<void> => undefined };
    const fs: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        await real.fs.rename(from, to);
        if (armed && to === paths.vectors) renamed = true;
      },
      readFile: async (path, encoding) => {
        if (armed && renamed && path === paths.vectors) {
          // The 3 second interval fires while the save reads its file back: the rename is done, the save has not recorded it as its own.
          armed = false;
          await hook.tick();
        }
        return real.fs.readFile(path, encoding);
      },
    };
    const { file, tick } = await open(root, {}, { ...real, fs });
    hook.tick = tick;
    await file.save({ aaaa: entryOf(1) });
    const heard: unknown[] = [];
    file.watch((change) => heard.push(change));
    await file.read();
    await tick();
    expect(heard).toEqual([]);
    armed = true;
    await file.save({ bbbb: entryOf(2) });
    await tick();
    // hostPort.ts: "Our own saves and our own marker are not changes."
    expect(heard).toEqual([]);
    expect(armed).toBe(false);
  });

  it("serves a same-size replacement made in the same clock tick from a new parse, and the poll hears it (the inode differs)", async () => {
    const root = await tempVault();
    const paths = indexPaths(root);
    const real = testEnv();
    // A filesystem with 2 second timestamps (FAT, HFS+, many network shares): the replacement keeps the old size and time.
    const coarse: IndexFs = {
      ...real.fs,
      stat: async (path) => {
        const stat = await real.fs.stat(path);
        return { size: stat.size, mtimeMs: Math.floor(stat.mtimeMs / 2000) * 2000, ino: stat.ino };
      },
    };
    const { file, tick } = await open(root, {}, { ...real, fs: coarse });
    const now = real.clock.now;
    const old = now - 31 * DAY;
    await fsp.mkdir(paths.dir, { recursive: true });
    // The CLI's next save prunes the old entry and adds one with as many passages: the same number of bytes.
    const before = fileText({ "00000000000000aa": entryOf(1, now), "00000000000000bb": entryOf(2, old) });
    const after = fileText({ "00000000000000aa": entryOf(1, now), "00000000000000cc": entryOf(3, now) });
    expect(after.length).toBe(before.length);
    await fsp.writeFile(paths.vectors, before);
    const heard: unknown[] = [];
    file.watch((change) => heard.push(change));
    const first = await file.read();
    expect(first.kind === "ok" && Object.keys(first.index.entries).sort()).toEqual(["00000000000000aa", "00000000000000bb"]);
    await tick();
    expect(heard).toEqual([]);
    // The CLI replaces the file by rename, within the same timestamp tick.
    await fsp.writeFile(`${paths.vectors}.cli-1.tmp`, after);
    await fsp.rename(`${paths.vectors}.cli-1.tmp`, paths.vectors);
    await tick();
    const second = await file.read();
    expect(heard).toEqual([{ file: true, others: null }]);
    expect(second.kind === "ok" && Object.keys(second.index.entries).sort()).toEqual(["00000000000000aa", "00000000000000cc"]);
  });
});

describe("two copies of the plugin in one Obsidian process (review of 031)", () => {
  const bunch = (from: number, count: number, passages: number): Record<string, VectorEntry> =>
    Object.fromEntries(
      Array.from({ length: count }, (_, i): [string, VectorEntry] => [
        (from + i).toString(16).padStart(16, "0"),
        { used: Date.now(), vector: vectorOf(from + i), passages: Array.from({ length: passages }, (__, j) => vectorOf((from + i) * 7 + j)) },
      ]),
    );

  it.each([
    ["the local and the store edition", "semantra-local 0.1.0", "semantra 0.1.0"],
    ["a plugin reloaded in the middle of a save", "semantra-local 0.1.0", "semantra-local 0.1.0"],
  ])("save at once without tearing each other's file: %s", async (_name, writerA, writerB) => {
    for (let round = 0; round < 4; round += 1) {
      const root = await tempVault();
      const paths = indexPaths(root);
      const env = testEnv();
      const a = createVectorIndexFile({ root, env, writer: writerA });
      const b = createVectorIndexFile({ root, env, writer: writerB, enabled: () => true });
      // About 1.6 and 0.8 MB, so Node writes each temp file in several chunks and the two writes overlap.
      const [one, two] = await Promise.all([a.save(bunch(0, 600, 4)), b.save(bunch(10_000, 300, 4))]);
      expect([one.status, two.status]).toEqual(["saved", "saved"]);
      const names = await fsp.readdir(paths.dir);
      expect(names.filter((name) => name.endsWith(".corrupt") || name.endsWith(".tmp"))).toEqual([]);
      // A rename after the other's read-back can still take its entries (026 allows it: the next run embeds them again); what must
      // never happen is a torn file, which is set aside as corrupt and loses everything.
      const read = await a.read();
      expect(read.kind).toBe("ok");
      expect(Object.keys(read.kind === "ok" ? read.index.entries : {}).length).toBeGreaterThanOrEqual(300);
    }
    // Four rounds of real megabyte files: about a second alone, over the default 5 s on a busy machine.
  }, 60_000);

  it("tells the other copy's marker from its own, though both have this process's id", async () => {
    const root = await tempVault();
    const env = testEnv();
    const local = await open(root, { writer: "semantra-local 0.1.0" }, env);
    const store = await open(root, { writer: "semantra 0.1.0" }, env);
    const heardByStore: IndexMarker[] = [];
    const heardByLocal = vi.fn();
    local.file.watch(heardByLocal);
    store.file.watch((change) => change.others && heardByStore.push(change.others));
    await local.tick();
    await store.tick();

    expect((await local.file.claim()).status).toBe("claimed");
    await local.file.beat(2, 9);
    expect(await local.file.others()).toBeNull();
    // The other copy's poll hears the marker; ours does not hear its own.
    await store.tick();
    await local.tick();
    expect(heardByStore).toHaveLength(1);
    expect(heardByLocal).not.toHaveBeenCalled();
    expect(await store.file.others()).toMatchObject({ writer: "semantra-local 0.1.0", pid: env.pid, done: 2, total: 9 });
    expect(await store.file.claim()).toMatchObject({ status: "busy", marker: { writer: "semantra-local 0.1.0" } });

    // A plugin reloaded: the new instance, with the same writer name, sees the old one's marker as another writer's until it is gone.
    const reloaded = await open(root, { writer: "semantra-local 0.1.0" }, env);
    expect(await reloaded.file.others()).toMatchObject({ done: 2, total: 9 });
    await local.file.release();
    expect(await reloaded.file.others()).toBeNull();
    expect(await store.file.others()).toBeNull();
  });

  it("does not take its own marker for another writer's while the claim is still on its way", async () => {
    const root = await tempVault();
    const paths = indexPaths(root);
    const real = testEnv();
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    let made = false;
    const fs: IndexFs = {
      ...real.fs,
      writeFile: async (path, data, options) => {
        await real.fs.writeFile(path, data, options);
        if (options?.flag === "wx" && path === paths.marker) {
          made = true;
          await gate;
        }
      },
    };
    const { file, tick } = await open(root, {}, { ...real, fs });
    const heard: unknown[] = [];
    file.watch((change) => heard.push(change));
    await tick();
    const claiming = file.claim();
    await vi.waitFor(() => expect(made).toBe(true));
    // The marker is on disk, and the handle that says it is ours is not here yet.
    const asked = file.others();
    await tick();
    letGo();
    expect(await claiming).toEqual({ status: "claimed" });
    expect(await asked).toBeNull();
    expect(heard).toEqual([]);
    await file.release();
  });
});

describe("the vault's folder on disk", () => {
  it("is what the file system adapter gives, and nothing where Obsidian has no such adapter", () => {
    expect(vaultRoot({ getBasePath: () => "/some/vault" })).toBe("/some/vault");
    expect(vaultRoot({ getBasePath: () => "" })).toBeNull();
    expect(vaultRoot({})).toBeNull();
    expect(vaultRoot(null)).toBeNull();
  });
});

describe("the real Node environment", () => {
  it("saves and reads through Node's own fs and the real clock, which is what main.js hands in", async () => {
    const root = await tempVault();
    const file = createVectorIndexFile({ root, env: nodeIndexEnv(), writer: "plugin 0.1.0" });
    expect(await file.save({ aaaa: entryOf(1) })).toEqual({ status: "saved", lost: [] });
    const read = await file.read();
    expect(read.kind === "ok" && Object.keys(read.index.entries)).toEqual(["aaaa"]);
    expect((await file.claim()).status).toBe("claimed");
    await file.release();
    const env = nodeIndexEnv();
    expect(env.pid).toBe(process.pid);
    expect(env.isAlive(process.pid)).toBe(true);
    expect(env.host).not.toBe("");
  });
});
