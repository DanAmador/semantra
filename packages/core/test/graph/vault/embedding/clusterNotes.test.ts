// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { clusterNotes, cosine, decodeInt8, encodeInt8, meanNormalised } from "../../../../index";
import { fitClusters } from "../../../../src/graph/vault/embedding/clusterNotes";

const vector = (...values: number[]): Float32Array => meanNormalised([Float32Array.from(values)]);

describe("clusterNotes", () => {
  it("partitions decoded note vectors by meaning and picks the note nearest each average", () => {
    const embeddedNotes = new Map([
      ["west-low", vector(-4, -1)],
      ["east-middle", vector(1, 0)],
      ["west-middle", vector(-1, 0)],
      ["east-high", vector(4, 1)],
      ["west-high", vector(-4, 1)],
      ["east-low", vector(4, -1)],
    ]);
    const notes = new Map([...embeddedNotes].map(([id, embedding]) => {
      return [id, decodeInt8(encodeInt8(embedding), embedding.length)!] as const;
    }));

    const groups = clusterNotes(notes, 2);
    expect(groups).toHaveLength(2);
    expect(groups).toEqual(expect.arrayContaining([
      { centralNoteId: "east-middle", memberIds: ["east-high", "east-low", "east-middle"], center: expect.any(Float32Array) },
      { centralNoteId: "west-middle", memberIds: ["west-high", "west-low", "west-middle"], center: expect.any(Float32Array) },
    ]));
    // A group's center is the one its notes were assigned to.
    for (const { memberIds, center } of groups) {
      const others = groups.filter((group) => group.center !== center);
      for (const id of memberIds) {
        for (const other of others) expect(cosine(notes.get(id)!, center)).toBeGreaterThan(cosine(notes.get(id)!, other.center));
      }
    }
    expect(clusterNotes(notes, 2)).toEqual(groups);
    expect(clusterNotes(new Map([...notes].reverse()), 2)).toEqual(groups);
  });

  it("returns one group per note when there are fewer notes than requested groups", () => {
    const notes = new Map([["b", vector(1, 0)], ["a", vector(0, 1)]]);
    expect(clusterNotes(notes, 6)).toEqual([
      { centralNoteId: "a", memberIds: ["a"], center: notes.get("a") },
      { centralNoteId: "b", memberIds: ["b"], center: notes.get("b") },
    ]);
    expect(clusterNotes(new Map(), 6)).toEqual([]);
  });

  it("keeps all groups nonempty even when embeddings coincide", () => {
    const shared = vector(1, 0);
    const notes = new Map(["e", "d", "c", "b", "a"].map((id) => [id, shared]));
    const groups = clusterNotes(notes, 3);

    expect(groups).toHaveLength(3);
    for (const { centralNoteId, memberIds } of groups) {
      expect(memberIds.length).toBeGreaterThan(0);
      expect(centralNoteId).toBe(memberIds[0]);
    }
    expect(groups.flatMap(({ memberIds }) => memberIds).sort()).toEqual([...notes.keys()].sort());
  });

  it("keeps sampled notes in their fitted group on cosine ties in a vault large enough to sample", () => {
    // One decoded int8 vector, as the vault index stores it, copied past the 1,024-note fit sample.
    let seed = 7;
    const embedding = meanNormalised([Float32Array.from({ length: 384 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32 - 0.5;
    })]);
    const shared = decodeInt8(encodeInt8(embedding), embedding.length)!;
    const ids = Array.from({ length: 1_025 }, (_, index) => `copy-${String(index).padStart(4, "0")}`);
    const notes = new Map(ids.map((id) => [id, shared] as const));

    const fit = fitClusters(ids.map(() => shared), 12);
    expect(fit.sampleIndices).toHaveLength(1_024);
    const groups = clusterNotes(notes, 12);
    const groupOf = new Map(groups.flatMap(({ memberIds }, group) => memberIds.map((id) => [id, group] as const)));

    const moved = fit.sampleIndices.filter((note, sampled) => groupOf.get(ids[note]!) !== fit.fittedMembership[sampled]);
    expect(moved).toEqual([]);
    expect(groups).toHaveLength(12);
    expect(groups.every(({ memberIds }) => memberIds.length > 0)).toBe(true);
    expect([...groupOf.keys()].sort()).toEqual(ids);
  });

  it("groups 5,000 random 384-dimensional vectors in under 200 ms in Node", () => {
    let seed = 42;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const notes = new Map<string, Float32Array>();
    for (let index = 0; index < 5_000; index += 1) {
      const embedding = Float32Array.from({ length: 384 }, () => 2 * random() - 1);
      notes.set(`note-${index}`, meanNormalised([embedding]));
    }

    const start = performance.now();
    const groups = clusterNotes(notes, 12);
    const elapsed = performance.now() - start;

    expect(elapsed, `grouping took ${elapsed.toFixed(1)} ms`).toBeLessThan(200);
    expect(groups).toHaveLength(12);
    for (const group of groups) expect(group.memberIds).toContain(group.centralNoteId);
    expect(groups.flatMap(({ memberIds }) => memberIds).sort()).toEqual([...notes.keys()].sort());
  });
});
