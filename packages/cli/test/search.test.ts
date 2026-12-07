import { promises as fsp } from "node:fs";
import { basename } from "node:path";

import { EMBED_RECIPE, embeddableText, passagesOf, recipeId, type VectorEntry } from "@semantra/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { indexPaths, readIndex } from "../src/indexFile";
import { IndexUnusableError, refreshIndex, type RefreshOptions } from "../src/refresh";
import { formatText, searchVault, type SearchOptions } from "../src/search";

import { cleanUp, exists, FakeEmbedder, fixtureVault, testEnv, write } from "./helpers";

/** What `promise` came to within `ms`: "resolved", "rejected: <message>", or "still pending". */
const outcome = (promise: Promise<unknown>, ms: number): Promise<string> =>
  Promise.race([
    promise.then(
      () => "resolved",
      (error: unknown) => `rejected: ${error instanceof Error ? error.message : String(error)}`,
    ),
    new Promise<string>((done) => setTimeout(() => done("still pending"), ms)),
  ]);

afterEach(cleanUp);

const NOTES = 6;

/** One run of `searchVault` on a vault with a fake embedder; what it embedded, said and made is returned beside the answer. */
const search = async (root: string, query: string, extra: Partial<SearchOptions> = {}, fake: FakeEmbedder = new FakeEmbedder()) => {
  const sizes: number[] = [];
  const said: string[] = [];
  const output = await searchVault({
    root,
    paths: indexPaths(root),
    env: testEnv({ sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 5))), now: () => Date.now() }),
    writer: "cli test",
    // Made once, like the command's: later asks get the same one.
    embedderFor: (size) => (sizes.length === 0 && sizes.push(size), fake),
    wait: false,
    say: (message) => said.push(message),
    query,
    limit: 10,
    ...extra,
  });
  return { output, fake, sizes, said };
};

const entriesIn = async (root: string): Promise<string[]> => {
  const read = await readIndex(indexPaths(root), testEnv());
  return read.kind === "ok" ? Object.keys(read.index.entries).sort() : [];
};

const MAPS = "how do maps resolve tickets";

describe("semantra search on a fixture vault", () => {
  it("embeds every note on the first run and ranks the wayfinder README first", async () => {
    const root = await fixtureVault();
    const { output, fake, sizes } = await search(root, MAPS);
    expect(output.notes).toBe(NOTES);
    expect(output.embedded).toBe(NOTES);
    expect(output.pending).toBe(0);
    expect(output.hits[0]!.path).toBe("wayfinder/README.md");
    expect(output.hits.map((hit) => hit.path)).not.toContain(".trash/old.md");
    expect(fake.texts).toHaveLength(NOTES + 1);
    expect(fake.texts.at(-1)).toBe(MAPS);
    // Six passages are worth one worker, not four.
    expect(sizes).toEqual([1]);
    expect(await entriesIn(root)).toHaveLength(NOTES);
  });

  it("embeds nothing on the second run but the query, on one worker", async () => {
    const root = await fixtureVault();
    const first = await search(root, MAPS);
    const second = await search(root, MAPS);
    expect(second.fake.texts).toEqual([MAPS]);
    expect(second.sizes).toEqual([1]);
    expect(second.output.embedded).toBe(0);
    expect(second.output.hits).toEqual(first.output.hits);
    // The marker was released, and the folder holds the file and its .gitignore only.
    expect((await fsp.readdir(indexPaths(root).dir)).sort()).toEqual([".gitignore", `vectors-${recipeId()}.json`]);
  });

  it("gives each hit its path, score, cosine and the best passage with its text rebuilt from the note", async () => {
    const root = await fixtureVault();
    const { output } = await search(root, MAPS);
    const hit = output.hits[0]!;
    expect(Object.keys(hit)).toEqual(["path", "score", "cosine", "passage"]);
    expect(Object.keys(hit.passage)).toEqual(["index", "cosine", "text"]);
    expect(hit.score).toBeGreaterThan(0);
    expect(hit.score).toBeLessThanOrEqual(1);
    const text = embeddableText({ path: hit.path, text: await fsp.readFile(`${root}/${hit.path}`, "utf8") });
    expect(hit.passage.text).toBe(passagesOf(text)[hit.passage.index]);
    expect(hit.passage.text.startsWith("Wayfinder")).toBe(true);
  });

  it("names the second passage when that is the one that matches", async () => {
    const root = await fixtureVault();
    const filler = Array.from({ length: 195 }, (_, index) => `filler${index}`).join(" ");
    await write(root, "long.md", `# Long\n\n${filler}\n\nGrafana dashboards alert on latency percentiles and error budgets.\n`);
    const { output } = await search(root, "grafana latency percentiles");
    const hit = output.hits.find((candidate) => candidate.path === "long.md")!;
    expect(hit.passage.index).toBe(1);
    expect(hit.passage.text).toContain("Grafana dashboards");
  });

  it("applies the limit after the ranking, and a note that holds the query's words ranks above a closer cosine", async () => {
    const root = await fixtureVault();
    const { output } = await search(root, "bake bread dough flour oven", { limit: 3 });
    expect(output.hits).toHaveLength(3);
    expect(output.hits[0]!.path).toBe("kitchen/Sourdough.md");
  });

  it("puts the note that holds the query's words first when another note has the better cosine", async () => {
    const root = await fixtureVault();
    const filler = Array.from({ length: 40 }, (_, index) => `filler${index}`).join(" ");
    await write(root, "words.md", `# Words\n\n${filler} marmalade zeppelin ${filler}\n`);
    // Shares the query's two stopwords and nothing else: a high cosine, no word BM25 counts.
    await write(root, "stops.md", "# Stops\n\nand the and the and the\n");
    const { output } = await search(root, "the marmalade and the zeppelin", { limit: 20 });
    const cosines = new Map(output.hits.map((hit) => [hit.path, hit.cosine]));
    expect(output.hits[0]!.path).toBe("words.md");
    expect(cosines.get("stops.md")!).toBeGreaterThan(cosines.get("words.md")!);
  });

  it("never lists a note with no vector, even when its text holds the query's words", async () => {
    const root = await fixtureVault();
    await write(root, "poison.md", "# Poison\n\nPOISON marmalade zeppelin marmalade zeppelin.\n");
    await write(root, "words.md", "# Words\n\nA marmalade on a zeppelin.\n");
    const { output } = await search(root, "marmalade zeppelin", {}, new FakeEmbedder({ failOn: (text) => text.includes("POISON") }));
    expect(output.failed).toBe(1);
    expect(output.hits[0]!.path).toBe("words.md");
    expect(output.hits.map((hit) => hit.path)).not.toContain("poison.md");
  });

  it("embeds only the note whose text changed, and nothing for a move, a frontmatter edit or CRLF", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);

    await write(root, "kitchen/Soup.md", "# Soup\n\nLentils, onions and stock simmer for an hour.\n");
    const edited = await search(root, MAPS);
    expect(edited.output.embedded).toBe(1);
    expect(edited.fake.texts).toHaveLength(2);
    expect(edited.fake.texts[0]).toContain("Lentils");

    await fsp.rename(`${root}/kitchen/Sourdough.md`, `${root}/Sourdough moved.md`);
    const raw = await fsp.readFile(`${root}/wayfinder/issues/002 Sizes.md`, "utf8");
    await write(root, "wayfinder/issues/002 Sizes.md", `---\nstatus: open\n---\n${raw.replace(/\n/g, "\r\n")}`);
    const moved = await search(root, MAPS);
    expect(moved.output.embedded).toBe(0);
    expect(moved.fake.texts).toEqual([MAPS]);
    expect(moved.output.hits.map((hit) => hit.path)).toContain("Sourdough moved.md");
  });

  it("embeds a text once when two notes hold it, and lists both", async () => {
    const root = await fixtureVault();
    await write(root, "copy/Soup.md", await fsp.readFile(`${root}/kitchen/Soup.md`, "utf8"));
    const { output, fake } = await search(root, "onions carrots stock soup");
    expect(output.notes).toBe(NOTES + 1);
    expect(output.embedded).toBe(NOTES + 1);
    expect(fake.texts.filter((text) => text.startsWith("Soup"))).toHaveLength(1);
    expect(output.hits.slice(0, 2).map((hit) => hit.path).sort()).toEqual(["copy/Soup.md", "kitchen/Soup.md"]);
  });

  it("goes without a vector for a note the model chokes on, keeps the rest, and tries it again next time", async () => {
    const root = await fixtureVault();
    await write(root, "poison.md", "# Poison\n\nPOISON text.\n");
    const first = await search(root, MAPS, {}, new FakeEmbedder({ failOn: (text) => text.includes("POISON") }));
    expect(first.output.failed).toBe(1);
    expect(first.output.pending).toBe(0);
    expect(first.output.hits.map((hit) => hit.path)).not.toContain("poison.md");
    expect(first.said.join("\n")).toContain("could not embed");
    expect(await entriesIn(root)).toHaveLength(NOTES);
    const second = await search(root, MAPS);
    expect(second.output.embedded).toBe(1);
    expect(await entriesIn(root)).toHaveLength(NOTES + 1);
  });

  it("fails with the model's own words when it will not load, writes no vector and leaves no marker", async () => {
    const root = await fixtureVault();
    const fake = new FakeEmbedder({ loadError: new Error("The model could not be downloaded: offline.") });
    await expect(search(root, MAPS, {}, fake)).rejects.toThrow("offline");
    expect(await entriesIn(root)).toEqual([]);
    expect(await exists(indexPaths(root).marker)).toBe(false);
  });

  it("treats a corrupt index as no index: it is set aside and the vault embedded again", async () => {
    const root = await fixtureVault();
    const paths = indexPaths(root);
    await fsp.mkdir(paths.dir);
    await fsp.writeFile(paths.vectors, "{\"format\":1,\"recipe\":{\"model\":");
    const { output } = await search(root, MAPS);
    expect(output.embedded).toBe(NOTES);
    expect(await exists(`${paths.vectors}.corrupt`)).toBe(true);
    expect(await entriesIn(root)).toHaveLength(NOTES);
  });

  it("will not touch an index of a newer format, and says so", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);
    const paths = indexPaths(root);
    const newer = (await fsp.readFile(paths.vectors, "utf8")).replace("\"format\":1", "\"format\":2");
    await fsp.writeFile(paths.vectors, newer);
    await expect(search(root, MAPS)).rejects.toThrow(IndexUnusableError);
    expect(await fsp.readFile(paths.vectors, "utf8")).toBe(newer);
  });

  it("touches an entry used more than a day ago so the prune spares it, and writes nothing else", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);
    const paths = indexPaths(root);
    const index = JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { entries: Record<string, VectorEntry> };
    const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000;
    for (const entry of Object.values(index.entries)) entry.used = twoDaysAgo;
    await fsp.writeFile(paths.vectors, JSON.stringify(index));
    const { fake } = await search(root, MAPS);
    expect(fake.texts).toEqual([MAPS]);
    const after = JSON.parse(await fsp.readFile(paths.vectors, "utf8")) as { entries: Record<string, VectorEntry> };
    expect(Object.values(after.entries).every((entry) => entry.used > twoDaysAgo)).toBe(true);
  });

  it("makes no folder in a vault whose notes are all embedded already (a read never writes)", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);
    await fsp.rm(indexPaths(root).dir, { recursive: true });
    // Nothing indexed and nothing embeddable: an empty folder of notes.
    const empty = await fixtureVault();
    for (const name of await fsp.readdir(empty)) if (!name.startsWith(".")) await fsp.rm(`${empty}/${name}`, { recursive: true });
    const { output } = await search(empty, MAPS);
    expect(output).toMatchObject({ notes: 0, hits: [], pending: 0 });
    expect(await exists(indexPaths(empty).dir)).toBe(false);
  });
});

/** Another writer's marker, fresh. */
const holdMarker = async (root: string, overrides: Record<string, unknown> = {}) => {
  const paths = indexPaths(root);
  await fsp.mkdir(paths.dir, { recursive: true });
  const now = Date.now();
  await fsp.writeFile(paths.marker, JSON.stringify({ writer: "plugin 0.1.0", pid: process.pid + 1, host: "other-host", since: now, beat: now, done: 120, total: 500, ...overrides }));
  return paths;
};

describe("when another writer is embedding", () => {
  it("answers from what the index holds, reports pending, starts no pass and loads no model for an empty index", async () => {
    const root = await fixtureVault();
    await holdMarker(root);
    const { output, fake, sizes, said } = await search(root, MAPS);
    expect(output).toMatchObject({ hits: [], pending: NOTES, embedded: 0 });
    expect(fake.texts).toEqual([]);
    expect(sizes).toEqual([]);
    expect(said.join("\n")).toContain(`pending: ${NOTES}`);
    expect(said.join("\n")).toContain("plugin 0.1.0 (120 of 500)");
    expect(said.join("\n")).toContain("--wait");
  });

  it("ranks what is already indexed, embeds only the query, and leaves the new note pending", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);
    await write(root, "new note.md", "# New\n\nSomething written since the last run.\n");
    await holdMarker(root);
    const { output, fake, sizes } = await search(root, MAPS);
    expect(output.pending).toBe(1);
    expect(output.embedded).toBe(0);
    expect(output.hits[0]!.path).toBe("wayfinder/README.md");
    expect(fake.texts).toEqual([MAPS]);
    expect(sizes).toEqual([1]);
  });

  it("with --wait, waits for the marker to clear, then reads what the other writer made and embeds nothing", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);
    const paths = indexPaths(root);
    const saved = await fsp.readFile(paths.vectors, "utf8");
    // The other writer is mid-pass: the file lacks one note's entry and its marker is fresh.
    const index = JSON.parse(saved) as { entries: Record<string, unknown> };
    const [lastDigest] = Object.keys(index.entries).slice(-1);
    delete index.entries[lastDigest!];
    await fsp.writeFile(paths.vectors, JSON.stringify(index));
    await holdMarker(root);
    setTimeout(() => {
      void fsp.writeFile(paths.vectors, saved).then(() => fsp.rm(paths.marker));
    }, 60);
    const { output, fake, said } = await search(root, MAPS, { wait: true, waitPollMs: 10 });
    expect(output.pending).toBe(0);
    expect(output.embedded).toBe(0);
    expect(fake.texts).toEqual([MAPS]);
    expect(said.join("\n")).toContain("waiting for plugin 0.1.0 (120 of 500)");
  });

  it("with --wait, takes the pass over when the other writer's marker goes stale", async () => {
    const root = await fixtureVault();
    const clock = { now: Date.now() };
    await holdMarker(root);
    const env = testEnv({ now: () => clock.now, sleep: async (ms) => void (clock.now += ms + 30_000) });
    const { output, fake } = await search(root, MAPS, { wait: true, env });
    expect(output.embedded).toBe(NOTES);
    expect(fake.texts).toHaveLength(NOTES + 1);
  });
});

describe("a pass that runs", () => {
  it("saves as it goes, beats its marker with its progress, and removes the marker at the end", async () => {
    const root = await fixtureVault();
    const paths = indexPaths(root);
    const fake = new FakeEmbedder({ delayMs: 40 });
    const done = search(root, MAPS, { saveEveryMs: 25, beatEveryMs: 20 }, fake);
    await vi.waitFor(async () => {
      const count = (await entriesIn(root)).length;
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(NOTES);
    }, { timeout: 2000, interval: 5 });
    const marker = JSON.parse(await fsp.readFile(paths.marker, "utf8")) as { writer: string; total: number };
    expect(marker).toMatchObject({ writer: "cli test", total: NOTES });
    expect((await done).output.embedded).toBe(NOTES);
    expect(await entriesIn(root)).toHaveLength(NOTES);
    expect(await exists(paths.marker)).toBe(false);
  });

  it("saves what it made, releases its marker and stops when it is told to (SIGINT, SIGTERM)", async () => {
    const root = await fixtureVault();
    const paths = indexPaths(root);
    const controller = new AbortController();
    const fake = new FakeEmbedder({ delayMs: 60 });
    const running = search(root, MAPS, { signal: controller.signal }, fake);
    // Two notes finish in the first 60 ms; the abort lands while the next two are in flight.
    await new Promise((done) => setTimeout(done, 90));
    controller.abort();
    const { output } = await running;
    expect(output.hits).toEqual([]);
    expect(output.pending).toBeGreaterThan(0);
    expect(output.pending).toBeLessThan(NOTES);
    expect(await entriesIn(root)).toHaveLength(NOTES - output.pending);
    expect(await exists(paths.marker)).toBe(false);
    expect(fake.closed).toBe(true);
  });

  it("reports every note pending when it is stopped while the model loads, and leaves no marker", async () => {
    const root = await fixtureVault();
    const controller = new AbortController();
    const running = search(root, MAPS, { signal: controller.signal }, new FakeEmbedder({ loadMs: 200 }));
    await new Promise((done) => setTimeout(done, 50));
    controller.abort();
    const { output } = await running;
    expect(output).toMatchObject({ hits: [], pending: NOTES, embedded: 0 });
    expect(await exists(indexPaths(root).marker)).toBe(false);
    expect(await entriesIn(root)).toEqual([]);
  });

  it("stops while the model loads for the query alone, when every note is indexed already", async () => {
    const root = await fixtureVault();
    await search(root, MAPS);
    const controller = new AbortController();
    const fake = new FakeEmbedder({ hangUntilClosed: true });
    const running = search(root, MAPS, { signal: controller.signal }, fake);
    await new Promise((done) => setTimeout(done, 50));
    controller.abort();
    expect(await outcome(running, 1000)).toMatch(/^rejected: /);
    expect(fake.closed).toBe(true);
  });

  it("stops while the model loads when the stop landed between taking the marker and starting the pass", async () => {
    const root = await fixtureVault();
    const paths = indexPaths(root);
    const controller = new AbortController();
    const base = testEnv({ now: () => Date.now(), sleep: async () => undefined });
    // The stop lands the moment the marker is made: the pass has begun, but its listener is added after.
    const env = {
      ...base,
      fs: {
        ...base.fs,
        writeFile: async (path: string, data: string, options?: { flag?: string }) => {
          await base.fs.writeFile(path, data, options);
          if (path === paths.marker && options?.flag === "wx") controller.abort();
        },
      },
    };
    const fake = new FakeEmbedder({ hangUntilClosed: true });
    const running = search(root, MAPS, { signal: controller.signal, env }, fake);
    expect(await outcome(running, 1000)).toBe("resolved");
    expect((await running).output).toMatchObject({ hits: [], pending: NOTES, embedded: 0 });
    expect(fake.closed).toBe(true);
    expect(await exists(paths.marker)).toBe(false);
  });

  it("carries on from the notes already saved after a stop", async () => {
    const root = await fixtureVault();
    const controller = new AbortController();
    const running = search(root, MAPS, { signal: controller.signal }, new FakeEmbedder({ delayMs: 60 }));
    await new Promise((done) => setTimeout(done, 90));
    controller.abort();
    const { output: stopped } = await running;
    const next = await search(root, MAPS);
    expect(next.output.embedded).toBe(stopped.pending);
    expect(next.output.pending).toBe(0);
  });
});

describe("refreshIndex alone", () => {
  it("embeds the missing notes for `semantra index`, with four workers when there is a lot to do", async () => {
    const root = await fixtureVault();
    for (let index = 0; index < 40; index += 1) await write(root, `many/n${index}.md`, `# Note ${index}\n\nSomething about topic ${index} and nothing else.\n`);
    const sizes: number[] = [];
    const options: RefreshOptions = {
      root,
      name: basename(root),
      paths: indexPaths(root),
      env: testEnv({ now: () => Date.now(), sleep: async () => undefined }),
      writer: "cli test",
      embedderFor: (size) => (sizes.push(size), new FakeEmbedder()),
      wait: false,
      say: () => undefined,
    };
    const result = await refreshIndex(options);
    expect(result).toMatchObject({ embedded: NOTES + 40, pending: 0, failed: 0, aborted: false });
    expect(sizes).toEqual([4]);
    expect(EMBED_RECIPE.dims).toBe(384);
  });
});

describe("a pool that stops mid-pass", () => {
  const refresh = async (root: string, fake: FakeEmbedder, said: string[]) =>
    refreshIndex({
      root,
      name: basename(root),
      paths: indexPaths(root),
      env: testEnv({ now: () => Date.now(), sleep: async () => undefined }),
      writer: "cli test",
      embedderFor: () => fake,
      wait: false,
      say: (message) => said.push(message),
    });

  it("leaves the notes it did not get to pending, and does not count them failed or say each one could not be embedded", async () => {
    const root = await fixtureVault();
    const said: string[] = [];
    const result = await refresh(root, new FakeEmbedder({ dieAfter: 2 }), said);
    expect(result).toMatchObject({ embedded: 2, failed: 0, pending: NOTES - 2, aborted: false });
    expect(result.stopped).toBe("An embedding worker stopped (exit 1).");
    expect(said.filter((line) => line.includes("could not embed"))).toEqual([]);
    expect(await entriesIn(root)).toHaveLength(2);
    expect(await exists(indexPaths(root).marker)).toBe(false);
  });

  it("carries on from there on the next run", async () => {
    const root = await fixtureVault();
    await refresh(root, new FakeEmbedder({ dieAfter: 2 }), []);
    const next = await refresh(root, new FakeEmbedder(), []);
    expect(next).toMatchObject({ embedded: NOTES - 2, failed: 0, pending: 0 });
    expect(next.stopped).toBeNull();
  });

  it("still counts a text the model choked on as failed, since the pool is fine", async () => {
    const root = await fixtureVault();
    const result = await refresh(root, new FakeEmbedder({ failOn: (text) => text.includes("Sourdough") }), []);
    expect(result.failed).toBe(1);
    expect(result.stopped).toBeNull();
  });

  it("fails `semantra search` with the pool's words, since the query has no pool left to embed it", async () => {
    const root = await fixtureVault();
    const running = search(root, MAPS, {}, new FakeEmbedder({ dieAfter: 2 }));
    await expect(running).rejects.toThrow(/An embedding worker stopped \(exit 1\)\. 4 notes have no vector yet/);
  });
});

describe("formatText", () => {
  it("prints each hit with its passage, shortened, and says when notes are pending", () => {
    const text = formatText({
      query: "q",
      vault: "/v",
      hits: [{ path: "a.md", score: 0.5, cosine: 0.4, passage: { index: 0, cosine: 0.4, text: "x ".repeat(300) } }],
      pending: 2,
      notes: 3,
      embedded: 0,
      failed: 0,
    });
    expect(text).toContain("1. a.md   score 0.50, cosine 0.40");
    expect(text).toContain("...");
    expect(text).toContain("pending: 2");
  });
});
