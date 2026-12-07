// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { termDoc, termIndex } from "../../../../src/graph/vault/embedding/lexical";
import { bestPassage, cosine, FULL_SCORE_DEVIATIONS, RRF_K, scoreSearch, scoreVectors } from "../../../../src/graph/vault/embedding/score";

const unit = (...values: number[]): Float32Array => {
  const norm = Math.hypot(...values);
  return Float32Array.from(values, (value) => value / norm);
};

describe("scoreVectors", () => {
  const vectors = new Map([
    ["near", unit(1, 0.1)],
    ["mid", unit(1, 1)],
    ["far", unit(0.1, 1)],
    ["opposite", unit(-1, -0.1)],
  ]);
  const query = unit(1, 0);

  it("scores deviations above the mean cosine over every vector, over the full-score distance", () => {
    const scored = scoreVectors(query, vectors, { limit: 10 });
    const cosines = [...vectors.values()].map((vector) => cosine(vector, query));
    const mean = cosines.reduce((sum, value) => sum + value, 0) / cosines.length;
    const deviation = Math.sqrt(cosines.reduce((sum, value) => sum + value * value, 0) / cosines.length - mean * mean);
    const near = scored.find((hit) => hit.id === "near")!;
    expect(near.cosine).toBeCloseTo(cosines[0]!, 6);
    expect(near.score).toBeCloseTo(Math.min(1, (cosines[0]! - mean) / deviation / FULL_SCORE_DEVIATIONS), 6);
    expect(scored.find((hit) => hit.id === "opposite")!.score).toBe(0);
  });

  it("sorts by cosine before it applies the limit, since the score clamps and ties", () => {
    const many = new Map<string, Float32Array>();
    for (let index = 0; index < 200; index += 1) many.set(`far${index}`, unit(0, 1));
    // Five vectors far above the mean: all clamp to 1, so only the cosine tells them apart.
    for (let index = 0; index < 5; index += 1) many.set(`n${index}`, unit(1, 0.01 * (index + 1)));
    const scored = scoreVectors(query, many, { limit: 3 });
    expect(scored.map((hit) => hit.id)).toEqual(["n0", "n1", "n2"]);
    expect(scored.every((hit) => hit.score === 1)).toBe(true);
    expect(scored[0]!.cosine).toBeGreaterThan(scored[1]!.cosine);
  });

  it("limits the answer to the ids asked for but scores against the whole set", () => {
    const some = scoreVectors(query, vectors, { limit: 10, ids: ["far", "missing", "near"] });
    expect(some.map((hit) => hit.id)).toEqual(["near", "far"]);
    // Alone, a vector is its own mean and scores 0; among the others it stands out.
    const alone = scoreVectors(query, new Map([["near", vectors.get("near")!]]), { limit: 10 });
    expect(alone[0]!.score).toBe(0);
    expect(some[0]!.score).toBeGreaterThan(0);
  });

  it("scores nothing for no vectors", () => {
    expect(scoreVectors(query, new Map(), { limit: 5 })).toEqual([]);
  });
});

describe("scoreSearch", () => {
  const query = unit(1, 0);
  // By cosine: close, words, mid, far, opposite.
  const vectors = new Map([
    ["close", unit(1, 0.1)],
    ["words", unit(1, 0.5)],
    ["mid", unit(1, 1)],
    ["far", unit(0.1, 1)],
    ["opposite", unit(-1, -0.1)],
  ]);
  const terms = termIndex([
    ["close", termDoc("a bot decides what to do")],
    ["words", termDoc("maps resolve tickets")],
    ["mid", termDoc("lanes run at the same time")],
    ["far", termDoc("laughs in a comedy set")],
    ["opposite", termDoc("stamina knocks a player down")],
    // Words, and no vector: never ranked.
    ["ghost", termDoc("maps resolve tickets, resolve tickets")],
  ]);

  it("is scoreVectors when there is no term index", () => {
    expect(scoreSearch(query, "maps", vectors, null, { limit: 10 })).toEqual(scoreVectors(query, vectors, { limit: 10 }));
    const ids = ["far", "close"];
    expect(scoreSearch(query, "maps", vectors, null, { limit: 10, ids })).toEqual(scoreVectors(query, vectors, { limit: 10, ids }));
  });

  it("puts first a note with a lower cosine that alone holds the query's words", () => {
    const scored = scoreSearch(query, "how do maps resolve tickets", vectors, terms, { limit: 10 });
    expect(scored.map((hit) => hit.id)).toEqual(["words", "close", "mid", "far", "opposite"]);
    expect(scored[0]!.cosine).toBeCloseTo(cosine(vectors.get("words")!, query), 6);
  });

  it("scores the fused value as deviations above its mean over every vector", () => {
    const scored = scoreSearch(query, "maps", vectors, terms, { limit: 10 });
    // Cosine ranks 1 to 5; "words" is also first by BM25.
    const fused = new Map([1, 2, 3, 4, 5].map((rank, index) => [[...vectors.keys()][index]!, 1 / (RRF_K + rank)]));
    fused.set("words", fused.get("words")! + 1 / (RRF_K + 1));
    const values = [...fused.values()];
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const deviation = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length - mean * mean);
    const words = scored.find((hit) => hit.id === "words")!;
    expect(words.score).toBeCloseTo(Math.min(1, (fused.get("words")! - mean) / deviation / FULL_SCORE_DEVIATIONS), 6);
    expect(scored.find((hit) => hit.id === "opposite")!.score).toBe(0);
  });

  it("ranks the whole set before it keeps the ids asked for, and never returns an id with no vector", () => {
    const whole = scoreSearch(query, "maps resolve tickets", vectors, terms, { limit: 10 }).map((hit) => hit.id);
    const some = scoreSearch(query, "maps resolve tickets", vectors, terms, { limit: 10, ids: ["mid", "ghost", "words", "far"] });
    expect(some.map((hit) => hit.id)).toEqual(whole.filter((id) => ["mid", "words", "far"].includes(id)));
    expect(whole).not.toContain("ghost");
    expect(scoreSearch(query, "maps", vectors, terms, { limit: 2 }).map((hit) => hit.id)).toEqual(["words", "close"]);
  });

  it("keeps the cosine order for a query with no words in any note", () => {
    const scored = scoreSearch(query, "the", vectors, terms, { limit: 10 });
    expect(scored.map((hit) => hit.id)).toEqual(scoreVectors(query, vectors, { limit: 10 }).map((hit) => hit.id));
  });
});

describe("bestPassage", () => {
  it("names the passage closest to the query by its index", () => {
    const hit = bestPassage(unit(1, 0), [unit(0, 1), unit(1, 0.2), unit(1, 1)]);
    expect(hit?.index).toBe(1);
    expect(hit?.cosine).toBeCloseTo(1 / Math.hypot(1, 0.2), 6);
  });

  it("gives the first of equal passages and nothing for a note with none", () => {
    expect(bestPassage(unit(1, 0), [unit(1, 0), unit(1, 0)])?.index).toBe(0);
    expect(bestPassage(unit(1, 0), [])).toBeNull();
  });
});
