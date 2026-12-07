// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { encodeInt8 } from "../../../../src/graph/vault/embedding/passages";
import { EMBED_RECIPE } from "../../../../src/graph/vault/embedding/recipe";
import {
  checkFreshness,
  emptyVectorIndex,
  ENTRY_MAX_AGE_MS,
  markerIsFresh,
  MARKER_STALE_MS,
  mergeDelta,
  missingAfterSave,
  parseMarker,
  parseVectorIndex,
  pruneVectorIndex,
  serializeVectorIndex,
  toCorpusEmbedding,
  touchEntries,
  USED_TOUCH_AGE_MS,
  VECTORS_FORMAT,
  type VectorEntry,
} from "../../../../src/graph/vault/embedding/vectorIndex";

const NOW = 1_761_590_000_000;
const DAY = 24 * 60 * 60 * 1000;

const vectorOf = (seed: number): string => encodeInt8(Float32Array.from({ length: EMBED_RECIPE.dims }, (_, index) => Math.sin(seed + index) / 4));
const entryOf = (seed: number, used = NOW, passages = 2): VectorEntry => ({
  used,
  vector: vectorOf(seed),
  passages: Array.from({ length: passages }, (_, index) => vectorOf(seed * 10 + index)),
});

const indexWith = (entries: Record<string, VectorEntry>) => ({ ...emptyVectorIndex("test 1"), entries });

describe("parseVectorIndex", () => {
  it("reads what serializeVectorIndex wrote", () => {
    const index = indexWith({ aaaa: entryOf(1), bbbb: entryOf(2) });
    const parsed = parseVectorIndex(serializeVectorIndex(index));
    expect(parsed).toEqual({ kind: "ok", index });
  });

  it("calls a file that is cut off or not an index torn, so the caller retries it", () => {
    const text = serializeVectorIndex(indexWith({ aaaa: entryOf(1) }));
    expect(parseVectorIndex(text.slice(0, text.length / 2)).kind).toBe("torn");
    expect(parseVectorIndex("").kind).toBe("torn");
    expect(parseVectorIndex("[]").kind).toBe("torn");
    expect(parseVectorIndex('{"format":1}').kind).toBe("torn");
    expect(parseVectorIndex('{"format":1,"recipe":{},"entries":[]}').kind).toBe("torn");
  });

  it("calls a file of another recipe foreign, which is not torn", () => {
    const other = { ...indexWith({}), recipe: { ...EMBED_RECIPE, revision: "main" } };
    expect(parseVectorIndex(JSON.stringify(other))).toEqual({ kind: "foreign", why: "recipe" });
  });

  it("refuses a format above its own and reads one at its own", () => {
    expect(parseVectorIndex(JSON.stringify({ ...indexWith({}), format: VECTORS_FORMAT + 1 }))).toEqual({ kind: "foreign", why: "format" });
    expect(parseVectorIndex(JSON.stringify({ ...indexWith({}), format: VECTORS_FORMAT })).kind).toBe("ok");
  });

  it("refuses a newer format whatever its layout, so one without `entries` is not called torn", () => {
    const layouts = [
      { format: VECTORS_FORMAT + 1, recipe: { ...EMBED_RECIPE }, shards: ["vectors-0.bin"] },
      { format: VECTORS_FORMAT + 1 },
      { format: VECTORS_FORMAT + 1, recipe: "a string", entries: [] },
    ];
    for (const layout of layouts) expect(parseVectorIndex(JSON.stringify(layout))).toEqual({ kind: "foreign", why: "format" });
    // At this build's own format, or with no usable format, a wrong shape is still torn.
    expect(parseVectorIndex(JSON.stringify({ format: VECTORS_FORMAT, recipe: { ...EMBED_RECIPE }, shards: [] })).kind).toBe("torn");
    expect(parseVectorIndex(JSON.stringify({ shards: [] })).kind).toBe("torn");
    expect(parseVectorIndex(JSON.stringify({ format: "2", recipe: {}, entries: {} })).kind).toBe("torn");
  });

  it("keeps fields it does not know, at the top and on an entry, and writes them back", () => {
    const text = JSON.stringify({ ...indexWith({ aaaa: { ...entryOf(1), lines: [[1, 4]] } }), extra: { from: "later" } });
    const parsed = parseVectorIndex(text);
    expect(parsed.kind === "ok" && parsed.index.extra).toEqual({ from: "later" });
    expect(parsed.kind === "ok" && parsed.index.entries.aaaa!.lines).toEqual([[1, 4]]);
    expect(JSON.parse(serializeVectorIndex(parsed.kind === "ok" ? parsed.index : indexWith({})))).toEqual(JSON.parse(text));
  });

  it("drops an entry of the wrong shape and keeps the rest", () => {
    const text = JSON.stringify({
      ...indexWith({ good: entryOf(1) }),
      entries: {
        good: entryOf(1),
        short: { used: NOW, vector: "AAAA", passages: ["AAAA"] },
        nopassages: { used: NOW, vector: vectorOf(2), passages: [] },
        junk: 5,
      },
    });
    const parsed = parseVectorIndex(text);
    expect(parsed.kind === "ok" && Object.keys(parsed.index.entries)).toEqual(["good"]);
  });
});

describe("mergeDelta", () => {
  it("adds what a writer made, keeps what the file had, and says who wrote it", () => {
    const base = indexWith({ aaaa: entryOf(1) });
    const merged = mergeDelta(base, { bbbb: entryOf(2) }, "cli 0.1.0");
    expect(Object.keys(merged.entries)).toEqual(["aaaa", "bbbb"]);
    expect(merged.writer).toBe("cli 0.1.0");
    expect(Object.keys(base.entries)).toEqual(["aaaa"]);
  });

  it("is a union: the same digest keeps its bytes and takes the larger used, in either order", () => {
    const older = entryOf(1, NOW - DAY);
    const newer = { ...entryOf(1, NOW), lines: [[1]] };
    const a = mergeDelta(indexWith({ aaaa: older }), { aaaa: newer }, "w");
    const b = mergeDelta(indexWith({ aaaa: newer }), { aaaa: older }, "w");
    expect(a.entries.aaaa!.used).toBe(NOW);
    expect(b.entries.aaaa!.used).toBe(NOW);
    expect(a.entries.aaaa!.vector).toBe(older.vector);
    expect(a.entries.aaaa!.lines).toEqual([[1]]);
  });
});

describe("pruneVectorIndex", () => {
  it("drops the entries nobody used for 30 days and keeps the rest", () => {
    const index = indexWith({ fresh: entryOf(1, NOW - DAY), edge: entryOf(2, NOW - ENTRY_MAX_AGE_MS), old: entryOf(3, NOW - ENTRY_MAX_AGE_MS - 1) });
    expect(Object.keys(pruneVectorIndex(index, NOW).entries)).toEqual(["fresh", "edge"]);
  });
});

describe("checkFreshness", () => {
  const index = indexWith({ held: entryOf(1, NOW), stale: entryOf(2, NOW - USED_TOUCH_AGE_MS - 1), day: entryOf(3, NOW - USED_TOUCH_AGE_MS) });

  it("puts a digest with no entry on the to-do list once, in the order listed", () => {
    const result = checkFreshness(index, ["new2", "held", "new1", "new2", "new1"], NOW);
    expect(result.missing).toEqual(["new2", "new1"]);
    expect(result.fresh).toBe(1);
  });

  it("touches an entry used more than a day ago and not a younger one", () => {
    expect(checkFreshness(index, ["held", "stale", "day"], NOW)).toEqual({ missing: [], touch: ["stale"], fresh: 3 });
  });

  it("asks for nothing when every digest has an entry", () => {
    expect(checkFreshness(index, ["held", "held"], NOW).missing).toEqual([]);
  });
});

describe("touchEntries and missingAfterSave", () => {
  it("moves used to now on the entries asked for, and skips a digest with no entry", () => {
    const index = indexWith({ aaaa: entryOf(1, NOW - 5 * DAY) });
    const touched = touchEntries(index, ["aaaa", "nope"], NOW);
    expect(Object.keys(touched)).toEqual(["aaaa"]);
    expect(touched.aaaa!.used).toBe(NOW);
    expect(index.entries.aaaa!.used).toBe(NOW - 5 * DAY);
  });

  it("names the digests a save wrote that the read-back does not hold", () => {
    expect(missingAfterSave(["aaaa", "bbbb", "cccc"], indexWith({ aaaa: entryOf(1), cccc: entryOf(3) }))).toEqual(["bbbb"]);
    expect(missingAfterSave([], indexWith({}))).toEqual([]);
  });
});

describe("toCorpusEmbedding", () => {
  const index = indexWith({ one: entryOf(1), two: entryOf(2), unused: entryOf(3) });

  it("gives each note the vector its current digest names", () => {
    const embedding = toCorpusEmbedding(index, [
      { path: "a.md", digest: "one" },
      { path: "copy/a.md", digest: "one" },
      { path: "b.md", digest: "two" },
      { path: "c.md", digest: "never-embedded" },
    ]);
    expect(embedding).toEqual({
      model: EMBED_RECIPE.model,
      dtype: "q8",
      dims: 384,
      encoding: "int8-base64",
      vectors: { "a.md": index.entries.one!.vector, "copy/a.md": index.entries.one!.vector, "b.md": index.entries.two!.vector },
      digests: { "a.md": "one", "copy/a.md": "one", "b.md": "two" },
    });
  });

  it("is null when no note has an entry", () => {
    expect(toCorpusEmbedding(index, [{ path: "x.md", digest: "nope" }])).toBeNull();
    expect(toCorpusEmbedding(index, [])).toBeNull();
  });
});

describe("the marker", () => {
  const marker = { writer: "cli 0.1.0", pid: 42, host: "mac", since: NOW - 1000, beat: NOW - 1000, done: 3, total: 9 };

  it("reads what was written and nothing malformed", () => {
    expect(parseMarker(JSON.stringify(marker))).toEqual(marker);
    expect(parseMarker("{")).toBeNull();
    expect(parseMarker('{"writer":"x"}')).toBeNull();
    expect(parseMarker("5")).toBeNull();
  });

  it("is fresh for a minute after its last beat", () => {
    expect(markerIsFresh({ ...marker, beat: NOW - MARKER_STALE_MS + 1 }, NOW)).toBe(true);
    expect(markerIsFresh({ ...marker, beat: NOW - MARKER_STALE_MS }, NOW)).toBe(false);
  });
});
