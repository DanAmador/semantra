// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { bm25, termDoc, termIndex, wordsOf } from "../../../../src/graph/vault/embedding/lexical";

describe("wordsOf", () => {
  it("lower-cases, splits on anything not a letter or digit, drops stopwords and stems", () => {
    expect(wordsOf("Tickets resolved, claiming")).toEqual(["ticket", "resolv", "claim"]);
    expect(wordsOf("How do the maps resolve tickets?")).toEqual(["map", "resolv", "ticket"]);
    expect(wordsOf("stories pass sessions")).toEqual(["story", "pass", "session"]);
  });

  it("takes accents off and gives no words outside a to z and 0 to 9", () => {
    expect(wordsOf("Café 2026")).toEqual(["caf", "2026"]);
    expect(wordsOf("Στάση")).toEqual([]);
    expect(wordsOf("")).toEqual([]);
  });
});

describe("termDoc and termIndex", () => {
  it("counts each word of a text, and how many docs hold each word", () => {
    const doc = termDoc("tickets and many tickets");
    expect(doc.length).toBe(3);
    expect([...doc.counts]).toEqual([
      ["ticket", 2],
      ["many", 1],
    ]);
    const index = termIndex([
      ["a.md", doc],
      ["b.md", termDoc("a ticket")],
    ]);
    expect(index.n).toBe(2);
    expect(index.avgLength).toBe(2);
    expect(index.df.get("ticket")).toBe(2);
    expect(index.df.get("many")).toBe(1);
  });

  it("is empty for no docs", () => {
    expect(termIndex([])).toMatchObject({ n: 0, avgLength: 0 });
  });
});

describe("bm25", () => {
  // Lengths 3, 2 and 2 words: a mean of 7/3.
  const index = termIndex([
    ["maps.md", termDoc("maps resolve tickets")],
    ["lanes.md", termDoc("tickets and lanes")],
    ["bot.md", termDoc("a bot decides")],
  ]);

  it("scores with k1 1.2 and b 0.75, worked out by hand", () => {
    // "resolve" is in 1 of 3 docs: idf = ln(1 + (3 - 1 + 0.5) / (1 + 0.5)); maps.md holds it once in 3 words.
    const expected = (Math.log(1 + 2.5 / 1.5) * 1 * 2.2) / (1 + 1.2 * (0.25 + (0.75 * 3) / (7 / 3)));
    const scores = bm25(index, "resolve");
    expect([...scores.keys()]).toEqual(["maps.md"]);
    expect(scores.get("maps.md")).toBeCloseTo(expected, 10);
  });

  it("counts a query word once, and leaves out docs holding none of the words", () => {
    expect(bm25(index, "tickets tickets")).toEqual(bm25(index, "tickets"));
    expect(bm25(index, "tickets").has("bot.md")).toBe(false);
    // The shorter doc holding the word scores higher.
    const tickets = bm25(index, "tickets");
    expect(tickets.get("lanes.md")!).toBeGreaterThan(tickets.get("maps.md")!);
  });

  it("scores nothing for a query of stopwords or an empty index", () => {
    expect(bm25(index, "how do the").size).toBe(0);
    expect(bm25(termIndex([]), "tickets").size).toBe(0);
  });
});
