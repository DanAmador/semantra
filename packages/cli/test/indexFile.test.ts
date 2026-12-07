import { promises as fsp } from "node:fs";

import { ENTRY_MAX_AGE_MS, emptyVectorIndex, markerFileName, MARKER_STALE_MS, mergeDelta, serializeVectorIndex, type IndexMarker, type VectorEntry } from "@semantra/core";
import { afterEach, describe, expect, it } from "vitest";

import { claimMarker, currentMarker, indexPaths, readIndex, saveIndex, type IndexFs } from "../src/indexFile";

import { cleanUp, exists, tempDir, testEnv, vectorOf } from "./helpers";

afterEach(cleanUp);

const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const entryFor = (text: string, used = NOW): VectorEntry => ({ used, vector: vectorOf(text), passages: [vectorOf(text)] });
const setup = async () => {
  const root = await tempDir();
  return { root, paths: indexPaths(root) };
};
const fileText = (entries: Record<string, VectorEntry>, extra: Record<string, unknown> = {}) =>
  serializeVectorIndex({ ...mergeDelta(emptyVectorIndex("other 1"), entries, "other 1"), ...extra });
const readEntries = async (path: string) => Object.keys((JSON.parse(await fsp.readFile(path, "utf8")) as { entries: object }).entries).sort();

describe("reading the index", () => {
  it("finds nothing where there is no file, and makes no folder to say so", async () => {
    const { paths } = await setup();
    expect(await readIndex(paths, testEnv())).toEqual({ kind: "missing" });
    expect(await exists(paths.dir)).toBe(false);
  });

  it("reads a file a save wrote", async () => {
    const { paths } = await setup();
    await saveIndex(paths, testEnv(), "cli 0.1.0", { aaaa: entryFor("a") });
    const read = await readIndex(paths, testEnv());
    expect(read.kind === "ok" && Object.keys(read.index.entries)).toEqual(["aaaa"]);
  });

  it("retries a torn file and reads it once it is whole", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const whole = fileText({ aaaa: entryFor("a") });
    await fsp.writeFile(paths.vectors, whole.slice(0, 100));
    let sleeps = 0;
    const env = testEnv({
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 2) await fsp.writeFile(paths.vectors, whole);
      },
    });
    const read = await readIndex(paths, env);
    expect(read.kind).toBe("ok");
    expect(sleeps).toBe(2);
  });

  it("calls a file corrupt when it stays torn and unchanged over three retries, and sets it aside", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, "{\"format\":1,\"recipe\":{");
    let slept = 0;
    const env = testEnv({ sleep: async (ms) => void (slept += ms) });
    expect(await readIndex(paths, env)).toEqual({ kind: "missing", corrupt: true });
    expect(slept).toBe(600);
    expect(await exists(paths.vectors)).toBe(false);
    expect(await fsp.readFile(`${paths.vectors}.corrupt`, "utf8")).toBe("{\"format\":1,\"recipe\":{");
  });

  it("calls a torn file busy, and leaves it, when its size moved meanwhile: someone is writing it", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, "{\"format\":1,");
    const env = testEnv({ sleep: async () => void (await fsp.appendFile(paths.vectors, "\"x\":1,")) });
    expect(await readIndex(paths, env)).toEqual({ kind: "busy" });
    expect(await exists(`${paths.vectors}.corrupt`)).toBe(false);
    expect(await exists(paths.vectors)).toBe(true);
  });

  it("refuses a header from another recipe and a format above its own, and touches neither", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const other = JSON.parse(fileText({ aaaa: entryFor("a") })) as { recipe: { revision: string } };
    other.recipe.revision = "main";
    await fsp.writeFile(paths.vectors, JSON.stringify(other));
    expect(await readIndex(paths, testEnv())).toEqual({ kind: "foreign", why: "recipe" });
    await fsp.writeFile(paths.vectors, fileText({ aaaa: entryFor("a") }, { format: 2 }));
    expect(await readIndex(paths, testEnv())).toEqual({ kind: "foreign", why: "format" });
    expect(await exists(`${paths.vectors}.corrupt`)).toBe(false);
  });

  it("refuses a newer format with another layout (no `entries`) and does not set it aside as corrupt", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const v2 = JSON.stringify({ format: 2, recipe: JSON.parse(fileText({})).recipe, shards: ["vectors-0.bin"] });
    await fsp.writeFile(paths.vectors, v2);
    expect(await readIndex(paths, testEnv())).toEqual({ kind: "foreign", why: "format" });
    expect(await fsp.readFile(paths.vectors, "utf8")).toBe(v2);
    expect(await exists(`${paths.vectors}.corrupt`)).toBe(false);
    expect(await saveIndex(paths, testEnv(), "cli 0.1.0", { bbbb: entryFor("b") })).toEqual({ status: "skipped", why: "foreign" });
    expect(await fsp.readFile(paths.vectors, "utf8")).toBe(v2);
    expect((await fsp.readdir(paths.dir)).sort()).toEqual([".gitignore", `vectors-${paths.id}.json`]);
  });
});

describe("saving the index", () => {
  it("makes the folder with a one-line .gitignore on the first save, and leaves no temp file", async () => {
    const { paths } = await setup();
    expect(await saveIndex(paths, testEnv(), "cli 0.1.0", { aaaa: entryFor("a") })).toEqual({ status: "saved", lost: [] });
    expect(await fsp.readFile(`${paths.dir}/.gitignore`, "utf8")).toBe("*\n");
    expect((await fsp.readdir(paths.dir)).sort()).toEqual([".gitignore", `vectors-${paths.id}.json`]);
    const saved = JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { format: number; writer: string; recipe: { dims: number } };
    expect(saved).toMatchObject({ format: 1, writer: "cli 0.1.0", recipe: { dims: 384 } });
  });

  it("adds to what another writer left, keeps the fields it does not know, and takes the larger used", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, fileText({ theirs: entryFor("theirs", NOW + 5000), both: entryFor("both", NOW + 5000) }, { later: { kept: true } }));
    const env = testEnv();
    env.clock.now = NOW;
    await saveIndex(paths, env, "cli 0.1.0", { mine: entryFor("mine"), both: entryFor("both", NOW) });
    const saved = JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { later: unknown; entries: Record<string, VectorEntry> };
    expect(Object.keys(saved.entries).sort()).toEqual(["both", "mine", "theirs"]);
    expect(saved.entries.both!.used).toBe(NOW + 5000);
    expect(saved.later).toEqual({ kept: true });
  });

  it("prunes an entry nobody used for 30 days, and keeps the ones used since", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const env = testEnv();
    env.clock.now = NOW;
    await fsp.writeFile(paths.vectors, fileText({ old: entryFor("old", NOW - ENTRY_MAX_AGE_MS - 1), recent: entryFor("recent", NOW - DAY) }));
    await saveIndex(paths, env, "cli 0.1.0", { mine: entryFor("mine") });
    expect(await readEntries(paths.vectors)).toEqual(["mine", "recent"]);
  });

  it("does not write over a file it cannot read, or one that is being written", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const newer = fileText({ aaaa: entryFor("a") }, { format: 2 });
    await fsp.writeFile(paths.vectors, newer);
    expect(await saveIndex(paths, testEnv(), "cli 0.1.0", { bbbb: entryFor("b") })).toEqual({ status: "skipped", why: "foreign" });
    expect(await fsp.readFile(paths.vectors, "utf8")).toBe(newer);
    await fsp.writeFile(paths.vectors, "{\"format\":1,");
    const env = testEnv({ sleep: async () => void (await fsp.appendFile(paths.vectors, "1,")) });
    expect(await saveIndex(paths, env, "cli 0.1.0", { bbbb: entryFor("b") })).toEqual({ status: "skipped", why: "busy" });
  });

  it("retries a rename the disk refuses for a moment, and gives the checkpoint up after about a second", async () => {
    const { paths } = await setup();
    const real = testEnv();
    let refusals = 2;
    const flaky: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        if (to === paths.vectors && refusals > 0) {
          refusals -= 1;
          throw Object.assign(new Error("busy"), { code: "EBUSY" });
        }
        return real.fs.rename(from, to);
      },
    };
    expect(await saveIndex(paths, { ...real, fs: flaky }, "cli 0.1.0", { aaaa: entryFor("a") })).toEqual({ status: "saved", lost: [] });

    refusals = Number.POSITIVE_INFINITY;
    const result = await saveIndex(paths, { ...real, fs: flaky }, "cli 0.1.0", { bbbb: entryFor("b") });
    expect(result).toEqual({ status: "skipped", why: "rename" });
    expect((await fsp.readdir(paths.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(await readEntries(paths.vectors)).toEqual(["aaaa"]);
  });

  it("deletes its temp file when writing it fails (a full disk), and says so by throwing", async () => {
    const { paths } = await setup();
    const real = testEnv();
    const full: IndexFs = {
      ...real.fs,
      writeFile: async (path, data, options) => {
        await real.fs.writeFile(path, data, options);
        // A full disk takes part of the text, then refuses the rest.
        if (path.endsWith(".tmp")) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
      },
    };
    await expect(saveIndex(paths, { ...real, fs: full }, "cli 0.1.0", { aaaa: entryFor("a") })).rejects.toThrow("no space");
    expect((await fsp.readdir(paths.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    expect(await exists(paths.vectors)).toBe(false);
  });

  it("reads the file back and saves again when another writer's rename took its entries", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, fileText({ base: entryFor("base") }));
    const real = testEnv();
    // Writer B read the file before A renamed, and renames its own version over A's right after.
    const bTemp = `${paths.vectors}.cli-9999.tmp`;
    await fsp.writeFile(bTemp, fileText({ base: entryFor("base"), fromB: entryFor("from b") }));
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
    const result = await saveIndex(paths, { ...real, fs: racing }, "cli 0.1.0", { fromA: entryFor("from a") });
    expect(result).toEqual({ status: "saved", lost: [] });
    expect(overwritten).toBe(true);
    // A's first save was overwritten, its read-back saw the entry missing, and the second save merged it with B's file.
    expect(await readEntries(paths.vectors)).toEqual(["base", "fromA", "fromB"]);
  });

  it("reports the entries it could not keep when a rival overwrites every attempt", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const real = testEnv();
    let attempt = 0;
    const hostile: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        await real.fs.rename(from, to);
        if (to === paths.vectors) {
          attempt += 1;
          await real.fs.writeFile(paths.vectors, fileText({ [`rival${attempt}`]: entryFor(`rival ${attempt}`) }));
        }
      },
    };
    const result = await saveIndex(paths, { ...real, fs: hostile }, "cli 0.1.0", { mine: entryFor("mine") });
    expect(result).toEqual({ status: "saved", lost: ["mine"] });
    expect(attempt).toBe(3);
  });

  it("clears the files of other recipes that nobody touched for 30 days, and keeps younger ones", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    const oldFile = `${paths.dir}/vectors-deadbeef.json`;
    const youngFile = `${paths.dir}/vectors-cafebabe.json`;
    await fsp.writeFile(oldFile, "{}");
    await fsp.writeFile(youngFile, "{}");
    const env = testEnv();
    env.clock.now = Date.now() + ENTRY_MAX_AGE_MS + DAY;
    const longAgo = new Date(Date.now() - 1000);
    await fsp.utimes(oldFile, longAgo, longAgo);
    await fsp.utimes(youngFile, new Date(env.clock.now - DAY), new Date(env.clock.now - DAY));
    await saveIndex(paths, env, "cli 0.1.0", { aaaa: entryFor("a", env.clock.now) });
    expect(await exists(oldFile)).toBe(false);
    expect(await exists(youngFile)).toBe(true);
  });
});

const markerOf = (overrides: Partial<IndexMarker> = {}): IndexMarker => ({ writer: "plugin 0.1.0", pid: 4242, host: "other-host", since: NOW, beat: NOW, done: 3, total: 9, ...overrides });
const putMarker = async (paths: ReturnType<typeof indexPaths>, marker: IndexMarker) => {
  await fsp.mkdir(paths.dir, { recursive: true });
  await fsp.writeFile(paths.marker, JSON.stringify(marker));
};

describe("the marker", () => {
  it("is made with the wx flag, so of two writers that start together only one gets it", async () => {
    const { paths } = await setup();
    const claims = await Promise.all([claimMarker(paths, testEnv({ pid: 1 }), "cli a"), claimMarker(paths, testEnv({ pid: 2 }), "cli b")]);
    expect(claims.map((claim) => claim.status).sort()).toEqual(["busy", "claimed"]);
    expect(paths.marker.endsWith(markerFileName(paths.id))).toBe(true);
  });

  it("makes the folder and its .gitignore, since a pass is about to write", async () => {
    const { paths } = await setup();
    await claimMarker(paths, testEnv(), "cli a");
    expect(await fsp.readFile(`${paths.dir}/.gitignore`, "utf8")).toBe("*\n");
  });

  it("is busy while another writer's beat is fresh, whoever it is", async () => {
    const { paths } = await setup();
    const env = testEnv();
    env.clock.now = NOW + 10_000;
    await putMarker(paths, markerOf());
    expect(await claimMarker(paths, env, "cli a")).toEqual({ status: "busy", marker: markerOf() });
    expect(await currentMarker(paths, env)).toEqual(markerOf());
  });

  it("takes a stale marker over by renaming it aside, and leaves nothing behind", async () => {
    const { paths } = await setup();
    const env = testEnv({ pid: 77, host: "this-host" });
    env.clock.now = NOW + MARKER_STALE_MS + 1;
    await putMarker(paths, markerOf());
    const claim = await claimMarker(paths, env, "cli a");
    expect(claim.status).toBe("claimed");
    expect(JSON.parse(await fsp.readFile(paths.marker, "utf8"))).toMatchObject({ writer: "cli a", pid: 77, host: "this-host" });
    expect((await fsp.readdir(paths.dir)).filter((name) => name.includes("stale"))).toEqual([]);
    expect(await currentMarker(paths, testEnv())).not.toBeNull();
  });

  it("lets only one of two writers that find the same stale marker take it", async () => {
    const { paths } = await setup();
    const clock = { now: NOW + MARKER_STALE_MS + 1 };
    await putMarker(paths, markerOf());
    const claims = await Promise.all([
      claimMarker(paths, testEnv({ pid: 1, host: "h", now: () => clock.now }), "cli a"),
      claimMarker(paths, testEnv({ pid: 2, host: "h", now: () => clock.now }), "cli b"),
    ]);
    expect(claims.map((claim) => claim.status).sort()).toEqual(["busy", "claimed"]);
  });

  it("does not displace a fresh marker another writer made between its read and its rename", async () => {
    const { paths } = await setup();
    const real = testEnv({ pid: 5, host: "this-host" });
    real.clock.now = NOW + MARKER_STALE_MS + 1;
    await putMarker(paths, markerOf());
    const theirs = markerOf({ writer: "cli rival", pid: 6, host: "other-host", since: real.clock.now, beat: real.clock.now });
    let swapped = false;
    const racing: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        if (from === paths.marker && !swapped) {
          swapped = true;
          await real.fs.writeFile(paths.marker, JSON.stringify(theirs));
        }
        return real.fs.rename(from, to);
      },
    };
    const claim = await claimMarker(paths, { ...real, fs: racing }, "cli a");
    expect(claim).toEqual({ status: "busy", marker: theirs });
    expect(JSON.parse(await fsp.readFile(paths.marker, "utf8"))).toEqual(theirs);
  });

  it("is stale at once when its owner is a process of this machine that is gone", async () => {
    const { paths } = await setup();
    const env = testEnv({ host: "this-host", isAlive: () => false });
    env.clock.now = NOW + 1000;
    await putMarker(paths, markerOf({ host: "this-host" }));
    expect((await claimMarker(paths, env, "cli a")).status).toBe("claimed");
    // A process of another machine cannot be looked at: its beat decides.
    await fsp.rm(paths.marker);
    await putMarker(paths, markerOf({ host: "far-host" }));
    expect((await claimMarker(paths, env, "cli a")).status).toBe("busy");
  });

  it("judges a marker that will not parse, a half-written one, by when the file was touched", async () => {
    const { paths } = await setup();
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.marker, "{\"writer\":");
    const env = testEnv();
    expect((await claimMarker(paths, env, "cli a")).status).toBe("busy");
    const long = new Date(Date.now() - 60_000);
    await fsp.utimes(paths.marker, long, long);
    expect((await claimMarker(paths, env, "cli a")).status).toBe("claimed");
  });

  it("beats with its progress and is removed by its owner, and only by it", async () => {
    const { paths } = await setup();
    const env = testEnv({ pid: 10, host: "this-host" });
    const claim = await claimMarker(paths, env, "cli a");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    env.clock.now += 5000;
    expect(await claim.handle.beat(4, 12)).toBe(true);
    expect(JSON.parse(await fsp.readFile(paths.marker, "utf8"))).toMatchObject({ pid: 10, done: 4, total: 12, beat: env.clock.now });
    await claim.handle.release();
    expect(await exists(paths.marker)).toBe(false);
  });

  it("stops beating and leaves a marker alone once another writer holds it", async () => {
    const { paths } = await setup();
    const env = testEnv({ pid: 10, host: "this-host" });
    const claim = await claimMarker(paths, env, "cli a");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    const theirs = markerOf({ pid: 99, since: env.clock.now + 1 });
    await fsp.writeFile(paths.marker, JSON.stringify(theirs));
    expect(await claim.handle.beat(1, 2)).toBe(false);
    expect(await claim.handle.beat(2, 2)).toBe(false);
    await claim.handle.release();
    expect(JSON.parse(await fsp.readFile(paths.marker, "utf8"))).toEqual(theirs);
  });

  it("keeps beating when a rival's takeover attempt moves the marker aside for a moment and puts it back", async () => {
    const { paths } = await setup();
    const env = testEnv({ pid: 10, host: "this-host" });
    const claim = await claimMarker(paths, env, "cli a");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    const aside = `${paths.marker}.stale-99-1`;
    await fsp.rename(paths.marker, aside);
    // The beat that lands in the window finds nothing at the path. That is not a lost marker.
    expect(await claim.handle.beat(1, 5)).toBe(true);
    await fsp.rename(aside, paths.marker).catch(() => undefined);
    env.clock.now += 5000;
    expect(await claim.handle.beat(2, 5)).toBe(true);
    expect(JSON.parse(await fsp.readFile(paths.marker, "utf8"))).toMatchObject({ pid: 10, done: 2, total: 5, beat: env.clock.now });
    await claim.handle.release();
    expect(await exists(paths.marker)).toBe(false);
  });

  it("does not overwrite a marker it cannot read, and does not give the marker up for it", async () => {
    const { paths } = await setup();
    const env = testEnv({ pid: 10, host: "this-host" });
    const claim = await claimMarker(paths, env, "cli a");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    const mine = await fsp.readFile(paths.marker, "utf8");
    await fsp.writeFile(paths.marker, "{\"writer\":");
    expect(await claim.handle.beat(1, 5)).toBe(true);
    expect(await fsp.readFile(paths.marker, "utf8")).toBe("{\"writer\":");
    await fsp.writeFile(paths.marker, mine);
    expect(await claim.handle.beat(2, 5)).toBe(true);
    expect(JSON.parse(await fsp.readFile(paths.marker, "utf8"))).toMatchObject({ done: 2 });
  });

  it("is not brought back by a beat that was still running when it was released", async () => {
    const { paths } = await setup();
    const real = testEnv({ pid: 10, host: "this-host" });
    let atRename: (() => void) | null = null;
    let letRenameGo: () => void = () => undefined;
    const gate = new Promise<void>((go) => (letRenameGo = go));
    const slow: IndexFs = {
      ...real.fs,
      rename: async (from, to) => {
        if (to === paths.marker) {
          atRename?.();
          await gate;
        }
        return real.fs.rename(from, to);
      },
    };
    const claim = await claimMarker(paths, { ...real, fs: slow }, "cli a");
    if (claim.status !== "claimed") throw new Error("expected a claim");
    const inRename = new Promise<void>((reached) => (atRename = reached));
    const beating = claim.handle.beat(1, 5);
    await inRename;
    const releasing = claim.handle.release();
    letRenameGo();
    await Promise.all([beating, releasing]);
    await new Promise((done) => setTimeout(done, 30));
    expect(await exists(paths.marker)).toBe(false);
    expect((await fsp.readdir(paths.dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
