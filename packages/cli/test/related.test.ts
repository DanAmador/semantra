import { promises as fsp } from "node:fs";

import { decodeInt8, EMBED_RECIPE, embeddableNotes, scoreVectors } from "@semantra/core";
import { afterEach, describe, expect, it } from "vitest";

import { indexPaths, readIndex } from "../src/indexFile";
import { NoteNameError } from "../src/notes";
import { formatRelated, relatedNotes, type RelatedOptions } from "../src/related";
import { readSnapshot } from "../src/vault";

import { cleanUp, exists, FakeEmbedder, fixtureVault, testEnv, write } from "./helpers";

afterEach(cleanUp);

const NOTES = 7;

/** One run of `relatedNotes` on a vault with a fake embedder; what it embedded and said is returned beside the answer. */
const related = async (root: string, note: string, extra: Partial<RelatedOptions> = {}, fake: FakeEmbedder = new FakeEmbedder()) => {
  const sizes: number[] = [];
  const said: string[] = [];
  const output = await relatedNotes({
    root,
    paths: indexPaths(root),
    env: testEnv({ sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 5))), now: () => Date.now() }),
    writer: "cli test",
    embedderFor: (size) => (sizes.length === 0 && sizes.push(size), fake),
    wait: false,
    say: (message) => said.push(message),
    note,
    limit: 10,
    ...extra,
  });
  return { output, fake, sizes, said };
};

const entriesIn = async (root: string): Promise<number> => {
  const read = await readIndex(indexPaths(root), testEnv());
  return read.kind === "ok" ? Object.keys(read.index.entries).length : 0;
};

describe("semantra related on the graph fixture", () => {
  it("embeds every note on the first run, names the nearest note first and never returns the note itself", async () => {
    const root = await fixtureVault("graph");
    const { output, fake } = await related(root, "Projects/Alpha.md");
    expect(output.note).toBe("Projects/Alpha.md");
    expect(output.vault).toBe(root);
    expect(output).toMatchObject({ notes: NOTES, embedded: NOTES, pending: 0, failed: 0 });
    // Alpha and Beta both edit the video's subtitles for the studio reel.
    expect(output.hits[0]!.path).toBe("Projects/Beta.md");
    expect(output.hits.map((hit) => hit.path)).not.toContain("Projects/Alpha.md");
    expect(output.hits).toHaveLength(NOTES - 1);
    // Every note, once; no query to embed.
    expect(fake.texts).toHaveLength(NOTES);
  });

  it("gives each hit a path, a score and a cosine, as search does, sorted by cosine, with no passage", async () => {
    const { output } = await related(await fixtureVault("graph"), "Alpha");
    expect(Object.keys(output)).toEqual(["note", "vault", "hits", "pending", "notes", "embedded", "failed"]);
    for (const hit of output.hits) {
      expect(Object.keys(hit)).toEqual(["path", "score", "cosine"]);
      expect(hit.score).toBeGreaterThanOrEqual(0);
      expect(hit.score).toBeLessThanOrEqual(1);
    }
    const cosines = output.hits.map((hit) => hit.cosine);
    expect(cosines).toEqual([...cosines].sort((a, b) => b - a));
    expect(cosines[0]).toBeGreaterThan(cosines.at(-1)!);
  });

  it("limits the hits after sorting", async () => {
    const root = await fixtureVault("graph");
    const all = await related(root, "Projects/Alpha.md");
    const two = await related(root, "Projects/Alpha.md", { limit: 2 });
    expect(two.output.hits).toEqual(all.output.hits.slice(0, 2));
  });

  it("embeds nothing and loads no model on a vault that was indexed, because the note's vector is in the index", async () => {
    const root = await fixtureVault("graph");
    const first = await related(root, "Projects/Alpha.md");
    const second = await related(root, "Notes/Plan.md");
    expect(second.output.embedded).toBe(0);
    expect(second.fake.readyCalls).toBe(0);
    expect(second.fake.texts).toEqual([]);
    expect(second.sizes).toEqual([]);
    expect(second.output.hits[0]!.path).not.toBe("Notes/Plan.md");
    // The first run's answer for Alpha is the second run's too.
    expect((await related(root, "Projects/Alpha.md")).output.hits).toEqual(first.output.hits);
  });

  it("embeds only the note whose text changed", async () => {
    const root = await fixtureVault("graph");
    await related(root, "Projects/Alpha.md");
    await write(root, "Notes/Plan.md", "# Plan\n\nPlan the subtitles and the video reel for the studio.\n");
    const again = await related(root, "Projects/Alpha.md");
    expect(again.output.embedded).toBe(1);
    expect(again.fake.texts).toHaveLength(1);
    expect(again.fake.texts[0]).toContain("subtitles");
  });

  it("finds the note by its path, its path without .md, or its file name in any case", async () => {
    const root = await fixtureVault("graph");
    const names = ["Projects/Alpha.md", "Projects/Alpha", "alpha", "ALPHA.md"];
    const answers = [];
    for (const name of names) answers.push((await related(root, name)).output);
    for (const answer of answers) expect(answer.note).toBe("Projects/Alpha.md");
    expect(new Set(answers.map((answer) => JSON.stringify(answer.hits))).size).toBe(1);
  });

  it("refuses an unknown or ambiguous name before it embeds anything, and writes nothing to the vault", async () => {
    const root = await fixtureVault("graph");
    const fake = new FakeEmbedder();
    const unknown = await related(root, "Gamma", {}, fake).catch((error: unknown) => error);
    expect(unknown).toBeInstanceOf(NoteNameError);
    const ambiguous = await related(root, "plan", {}, fake).catch((error: unknown) => error as NoteNameError);
    expect(ambiguous).toBeInstanceOf(NoteNameError);
    expect((ambiguous as NoteNameError).candidates).toEqual(["Dup/Plan.md", "Notes/Plan.md"]);
    expect(fake.texts).toEqual([]);
    expect(fake.readyCalls).toBe(0);
    expect(await exists(indexPaths(root).dir)).toBe(false);
  });

  it("scores the other notes against the note's own vector with core's scorer, the note itself left out of the mean", async () => {
    const root = await fixtureVault("graph");
    const { output } = await related(root, "Projects/Alpha.md");
    const read = await readIndex(indexPaths(root), testEnv());
    if (read.kind !== "ok") throw new Error("no index");
    const snapshot = await readSnapshot(root);
    const vectors = new Map<string, Float32Array>();
    for (const note of embeddableNotes(snapshot.bundle, snapshot.files)) vectors.set(note.path, decodeInt8(read.index.entries[note.digest]!.vector, EMBED_RECIPE.dims)!);
    const own = vectors.get("Projects/Alpha.md")!;
    vectors.delete("Projects/Alpha.md");
    const expected = scoreVectors(own, vectors, { limit: 10 }).map(({ id, score, cosine }) => ({ path: id, score: Math.round(score * 1e4) / 1e4, cosine: Math.round(cosine * 1e4) / 1e4 }));
    expect(output.hits).toEqual(expected);
  });

  it("says a note with no text to compare has no neighbours, and loads no model for it", async () => {
    const root = await fixtureVault("graph");
    await related(root, "Projects/Alpha.md");
    // A file name of one space: its label is a space and its body is empty, so nothing is embeddable.
    await write(root, " .md", "");
    const { output, fake, said } = await related(root, " .md");
    expect(output.hits).toEqual([]);
    expect(said.join("\n")).toContain("has no text to compare");
    expect(fake.readyCalls).toBe(0);
  });
});

/** Another writer's marker, fresh. */
const holdMarker = async (root: string) => {
  const paths = indexPaths(root);
  await fsp.mkdir(paths.dir, { recursive: true });
  const now = Date.now();
  await fsp.writeFile(paths.marker, JSON.stringify({ writer: "plugin 0.1.0", pid: process.pid + 1, host: "other-host", since: now, beat: now, done: 3, total: 9 }));
};

describe("when another writer is embedding", () => {
  it("answers [] with every note pending, and loads no model, while nothing is indexed", async () => {
    const root = await fixtureVault("graph");
    await holdMarker(root);
    const { output, fake, said } = await related(root, "Projects/Alpha.md");
    expect(output).toMatchObject({ hits: [], pending: NOTES, embedded: 0 });
    expect(fake.readyCalls).toBe(0);
    expect(said.join("\n")).toContain(`pending: ${NOTES}`);
    expect(said.join("\n")).toContain("--wait");
  });

  it("embeds the note itself when the index lacks it, ranks the indexed notes against it and writes nothing", async () => {
    const root = await fixtureVault("graph");
    await related(root, "Projects/Alpha.md");
    await write(root, "Projects/Gamma.md", "# Gamma\n\nGamma edits video subtitles and cuts text for the studio reel.\n");
    await holdMarker(root);
    const { output, fake, sizes } = await related(root, "Gamma");
    expect(output.note).toBe("Projects/Gamma.md");
    // The one new note is the one asked about: it is embedded here, so it is no longer waiting.
    expect(output).toMatchObject({ pending: 0, embedded: 0 });
    expect(output.hits).toHaveLength(NOTES);
    expect(["Projects/Alpha.md", "Projects/Beta.md"]).toContain(output.hits[0]!.path);
    expect(fake.texts).toHaveLength(1);
    expect(fake.texts[0]).toContain("Gamma edits video");
    expect(sizes).toEqual([1]);
    // Another writer holds the vault: nothing of this run's is saved.
    expect(await entriesIn(root)).toBe(NOTES);
  });

  it("leaves other new notes pending", async () => {
    const root = await fixtureVault("graph");
    await related(root, "Projects/Alpha.md");
    await write(root, "Projects/Gamma.md", "# Gamma\n\nGamma is new.\n");
    await write(root, "Projects/Delta.md", "# Delta\n\nDelta is new too.\n");
    await holdMarker(root);
    const { output } = await related(root, "Gamma");
    expect(output.pending).toBe(1);
    expect(output.hits.map((hit) => hit.path)).not.toContain("Projects/Delta.md");
  });
});

describe("a run that fails", () => {
  it("fails with the model's own words when the note must be embedded and the model will not load", async () => {
    const root = await fixtureVault("graph");
    await expect(related(root, "Projects/Alpha.md", {}, new FakeEmbedder({ loadError: new Error("offline") }))).rejects.toThrow("offline");
    expect(await exists(indexPaths(root).marker)).toBe(false);
  });

  it("throws what stopped the pool, as search does, rather than answer without the notes it did not get to", async () => {
    const root = await fixtureVault("graph");
    await expect(related(root, "Projects/Alpha.md", {}, new FakeEmbedder({ dieAfter: 2 }))).rejects.toThrow(/have no vector yet/);
  });

  it("returns an empty answer, not an error, when it is stopped", async () => {
    const root = await fixtureVault("graph");
    const controller = new AbortController();
    const fake = new FakeEmbedder({ delayMs: 50 });
    setTimeout(() => controller.abort(), 70);
    const { output } = await related(root, "Projects/Alpha.md", { signal: controller.signal }, fake);
    expect(output.hits).toEqual([]);
    expect(output.pending).toBeGreaterThan(0);
  });
});

describe("formatRelated", () => {
  it("prints each hit on a line, and says when notes are pending", () => {
    const text = formatRelated({
      note: "a.md",
      vault: "/v",
      hits: [{ path: "b.md", score: 0.5, cosine: 0.4321 }],
      pending: 2,
      notes: 3,
      embedded: 0,
      failed: 0,
    });
    expect(text).toBe("1. b.md   score 0.50, cosine 0.43\npending: 2 notes have no vector yet.\n");
  });

  it("says when there is nothing to show", () => {
    const base = { note: "a.md", vault: "/v", hits: [], notes: 3, embedded: 0, failed: 0 };
    expect(formatRelated({ ...base, pending: 0 })).toBe("No related notes found.\n");
    expect(formatRelated({ ...base, pending: 3 })).toContain("No notes are indexed yet.");
  });
});
