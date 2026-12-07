import { describe, expect, it } from "vitest";

import { fileTextTasks } from "./fileTextTasks";
import { CHUNK_SIZE, countLineEnds, jsonTextWriter, linesIn, textChunks } from "./jsonText";

/** Everything the writer gives, in steps of `size`. */
const writeAll = (value: unknown, size: number): { text: string; steps: number } => {
  const writer = jsonTextWriter(value);
  let text = "";
  let steps = 0;
  while (!writer.done) {
    text += writer.next(size);
    steps += 1;
  }
  return { text, steps };
};

/** A made-up export: parts with names, places and measures, the links between them, and a header. */
const madeUpExport = (parts: number) => ({
  schema: "2.0",
  draft: false,
  title: "Garden bench",
  empty: {},
  none: [],
  parts: Array.from({ length: parts }, (_, index) => ({
    index,
    name: `Slat ${index} “oak”, café\n`,
    place: [index * 0.125, -index / 3, 1e21],
    tags: index % 3 === 0 ? [] : ["wood", null, true],
    nested: { depth: { deeper: [[index, [index + 1]]] } },
  })),
  links: Array.from({ length: parts - 1 }, (_, index) => ({ from: index, to: index + 1, kind: "touches" })),
});

describe("jsonTextWriter (#205)", () => {
  it("writes what JSON.stringify writes with two spaces, whatever the size of its steps", () => {
    const value = madeUpExport(40);
    const expected = JSON.stringify(value, null, 2);
    for (const size of [1, 7, 100, 4096, 1_000_000]) expect(writeAll(value, size).text).toBe(expected);
  });

  it("writes scalars, empty containers, and what JSON.stringify leaves out or turns to null", () => {
    const cases: unknown[] = [
      0,
      -0,
      "a \"quoted\" line\nand a tab\t",
      null,
      true,
      [],
      {},
      [undefined, () => 1, 2],
      { kept: 1, gone: undefined, fn: () => 1 },
      { only: undefined },
      { when: new Date(Date.UTC(2026, 8, 30)) },
      Number.NaN,
      [[[]], [{}]],
    ];
    for (const value of cases) expect(writeAll(value, 3).text).toBe(JSON.stringify(value, null, 2));
  });

  it("gives no text for a value JSON.stringify writes nothing for", () => {
    const writer = jsonTextWriter(undefined);
    expect(writer.next(10)).toBe("");
    expect(writer.done).toBe(true);
  });

  it("writes only as far as it is asked", () => {
    const value = madeUpExport(5_000);
    const writer = jsonTextWriter(value);
    const first = writer.next(1_000);
    expect(first.length).toBeGreaterThanOrEqual(1_000);
    // One step runs past what was asked by one value at most: here a few hundred characters.
    expect(first.length).toBeLessThan(2_000);
    expect(writer.done).toBe(false);
    expect(JSON.stringify(value, null, 2).startsWith(first)).toBe(true);
  });

  it("writes a deep file without a deep call stack", () => {
    let deep: unknown = "bottom";
    // Three thousand levels: a writer that called itself for each would need as many frames.
    for (let depth = 0; depth < 3_000; depth += 1) deep = [deep];
    const { text } = writeAll(deep, 64 * 1024);
    expect(text.startsWith("[\n  [\n    [")).toBe(true);
    expect(text).toContain('"bottom"');
    expect(countLineEnds(text)).toBe(6_000);
  });
});

describe("textChunks (#205)", () => {
  it("shows a file under 64 KB whole, in one chunk that is the last", () => {
    const value = madeUpExport(30);
    const text = JSON.stringify(value, null, 2);
    expect(text.length).toBeLessThan(CHUNK_SIZE);
    const chunks = textChunks(value);
    expect(chunks.next()).toEqual({ text, last: true });
    expect(chunks.next()).toBeNull();
  });

  it("cuts a larger file after the last whole line of each 64 KB, and the chunks together are the file", () => {
    const value = madeUpExport(2_000);
    const text = JSON.stringify(value, null, 2);
    expect(text.length).toBeGreaterThan(4 * CHUNK_SIZE);
    const chunks = textChunks(value);
    const seen: string[] = [];
    for (let chunk = chunks.next(); chunk; chunk = chunks.next()) {
      expect(chunk.text.length).toBeLessThanOrEqual(CHUNK_SIZE);
      if (!chunk.last) {
        expect(chunk.text.endsWith("\n")).toBe(true);
        // The next line would not have fitted: the chunk is as full as whole lines make it.
        const rest = text.slice(seen.join("").length + chunk.text.length);
        expect(chunk.text.length + rest.indexOf("\n") + 1).toBeGreaterThan(CHUNK_SIZE);
      }
      seen.push(chunk.text);
    }
    expect(seen.join("")).toBe(text);
    expect(seen.length).toBe(Math.ceil(text.length / CHUNK_SIZE));
  });

  it("cuts a line longer than a chunk where the chunk ends, so the first chunk is never nearly empty", () => {
    const value = { long: "x".repeat(CHUNK_SIZE * 2) };
    const chunks = textChunks(value);
    const first = chunks.next()!;
    // Whole lines would give "{" alone: the chunk is full, and cut inside the long line.
    expect(first.text.length).toBe(CHUNK_SIZE);
    expect(first.text.startsWith('{\n  "long": "xxx')).toBe(true);
    expect(first.last).toBe(false);
    let rest = "";
    for (let chunk = chunks.next(); chunk; chunk = chunks.next()) rest += chunk.text;
    expect(first.text + rest).toBe(JSON.stringify(value, null, 2));
  });

  it("still ends a chunk at a line's end when whole lines fill at least half of it", () => {
    const value = { head: "y".repeat(CHUNK_SIZE / 2 + 10), long: "x".repeat(CHUNK_SIZE) };
    const first = textChunks(value).next()!;
    expect(first.text.endsWith("\n")).toBe(true);
    expect(first.text.length).toBeGreaterThanOrEqual(CHUNK_SIZE / 2);
  });

  it("counts the lines a text shows", () => {
    expect(linesIn("")).toBe(0);
    expect(linesIn("{}")).toBe(1);
    expect(linesIn("{\n")).toBe(1);
    expect(linesIn("{\n  \"a\": 1\n}")).toBe(3);
  });
});

// From the #205 review: the writer, the chunks and the Worker's count, against JSON.stringify,
// over random values from a seeded generator, so a failure repeats.
describe("jsonTextWriter over random values", () => {
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const STRINGS = ["", "a", "é", " ", "😀", "\ud800", 'quote"back\\slash', "tab\tnew\nline", "ctrl\u0001", "long".repeat(40)];
  const NUMBERS = [0, -0, 1, -1, 1.5, 1e21, 1e-7, Number.MAX_SAFE_INTEGER, 5e-324, 1.7976931348623157e308, Number.NaN, Infinity];
  const make = (rand: () => number, depth: number): unknown => {
    const pick = rand();
    if (depth > 5 || pick < 0.35) {
      const scalar = rand();
      if (scalar < 0.3) return STRINGS[Math.floor(rand() * STRINGS.length)];
      if (scalar < 0.6) return NUMBERS[Math.floor(rand() * NUMBERS.length)];
      if (scalar < 0.7) return null;
      if (scalar < 0.8) return rand() < 0.5;
      if (scalar < 0.9) return undefined;
      return () => 1;
    }
    if (pick < 0.65) return Array.from({ length: Math.floor(rand() * 5) }, () => make(rand, depth + 1));
    const record: Record<string, unknown> = {};
    const count = Math.floor(rand() * 5);
    for (let index = 0; index < count; index += 1) {
      const key = rand() < 0.2 ? STRINGS[Math.floor(rand() * STRINGS.length)]! : rand() < 0.2 ? String(Math.floor(rand() * 10)) : `k${index}`;
      record[key] = make(rand, depth + 1);
    }
    return record;
  };
  const chunksOf = (value: unknown, size: number): string[] => {
    const chunks = textChunks(value);
    const out: string[] = [];
    for (let chunk = chunks.next(size); chunk; chunk = chunks.next(size)) out.push(chunk.text);
    return out;
  };

  it("writes what JSON.stringify writes, at every step and chunk size, and the Worker counts the same lines", () => {
    const rand = seeded(42);
    for (let run = 0; run < 1_000; run += 1) {
      const value = make(rand, 0);
      const expected = JSON.stringify(value, null, 2) ?? "";
      for (const size of [1, 3, 17, 1000]) expect(writeAll(value, size).text).toBe(expected);
      for (const size of [2, 5, 13, 64]) expect(chunksOf(value, size).join("")).toBe(expected);
      expect(fileTextTasks.measure({ json: value }).lines).toBe(linesIn(expected));
    }
  });

  it("keeps a surrogate pair whole across a cut when the chunks are joined", () => {
    const value = { k: `${"a".repeat(10)}😀${"b".repeat(10)}` };
    expect(chunksOf(value, 20).join("")).toBe(JSON.stringify(value, null, 2));
  });
});
