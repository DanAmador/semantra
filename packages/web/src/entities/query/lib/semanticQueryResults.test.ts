import { beforeEach, describe, expect, it } from "vitest";

import {
  influenceBySemanticQuery,
  influenceBySink,
  mergeSemanticProjectMatches,
  remapScoreToInfluence,
  signedInfluenceBySink,
  sinkMembership,
} from "./semanticQueryResults";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import type {
  SemanticQueryResultEntry,
  SemanticQueryResultRow,
} from "@/entities/query/model/semanticQuery";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";

describe("semanticQueryResults", () => {
  it("merges attached project matches into ranked, enriched rows", () => {
    const { rows, statuses } = mergeSemanticProjectMatches({
      queryId: "semantic:item",
      threshold01: 0.5,
      scene: {
        hasNode: (id) => id === "item-1",
        getNodeAttributes: (id) =>
          id === "item-1"
            ? { label: "Sword", type: "Item", tags: ["gear"] }
            : undefined,
      },
      projects: [
        {
          sourceId: "project-a",
          sourceName: "A",
          graphData: {
            nodes: [
              { id: "item-1", label: "Old Sword", type: "Item" },
              { id: "npc-1", label: "Guard", type: "NPC" },
            ],
            links: [],
          },
          matches: [
            { nodeId: "npc-1", score: 0.2 },
            { nodeId: "item-1", score: 0.9 },
          ],
        },
      ],
    });

    expect(statuses).toEqual([
      { sourceId: "project-a", sourceName: "A", status: "ready" },
    ]);
    expect(rows.map((row) => row.nodeId)).toEqual(["item-1", "npc-1"]);
    expect(rows[0]).toMatchObject({
      rank: 1,
      label: "Sword",
      type: "Item",
      inScene: true,
      passesThreshold: true,
    });
    expect(rows[1]).toMatchObject({
      rank: 2,
      inScene: false,
      passesThreshold: false,
    });
  });

  it("derives query and remapped sink influence from enabled in-scene threshold matches", () => {
    const descriptor = semanticQueryDescriptor("semantic:sink:s1", {
      queryText: "magic item",
      threshold01: 0.7,
      limit: 500,
      scope: "attached-scene",
      mode: "sink",
      sinkId: "s1",
    });
    const entries = {
      [descriptor.id]: {
        descriptor,
        enabled: true,
        statuses: [],
        rows: [
          {
            queryId: descriptor.id,
            sourceId: "project-a",
            nodeId: "item-1",
            score: 0.75,
            rank: 1,
            inScene: true,
            passesThreshold: true,
          },
          {
            queryId: descriptor.id,
            sourceId: "project-a",
            nodeId: "item-2",
            score: 0.8,
            rank: 2,
            inScene: false,
            passesThreshold: true,
          },
          {
            queryId: descriptor.id,
            sourceId: "project-a",
            nodeId: "item-3",
            score: 0.9,
            rank: 3,
            inScene: true,
            passesThreshold: true,
          },
        ],
      },
    };

    expect(influenceBySemanticQuery(entries).get(descriptor.id)).toEqual(
      new Map([
        ["item-1", 0.75],
        ["item-3", 0.9],
      ])
    );
    const sinkInfluence = influenceBySink(entries).get("s1");
    expect(sinkInfluence?.get("item-1")).toBeCloseTo(0.25);
    expect(sinkInfluence?.get("item-3")).toBe(1);
  });

  it("remaps passing semantic scores across the active threshold range", () => {
    expect(remapScoreToInfluence(0.7, 0.7, 0.9)).toBe(0);
    expect(remapScoreToInfluence(0.8, 0.7, 0.9)).toBeCloseTo(0.5);
    expect(remapScoreToInfluence(0.9, 0.7, 0.9)).toBe(1);
    expect(remapScoreToInfluence(0.9, 0.9, 0.9)).toBe(1);
  });
});

// A row counts iff it is BOTH in the current scene AND passes the score threshold.
describe("sinkMembership (SU14 membership join)", () => {
  const row = (
    nodeId: string,
    inScene: boolean,
    passesThreshold: boolean
  ): SemanticQueryResultRow => ({
    queryId: "semantic:sink:m1",
    sourceId: "s1",
    nodeId,
    score: 0.5,
    rank: 1,
    inScene,
    passesThreshold,
  });

  const entryWith = (rows: SemanticQueryResultRow[]): SemanticQueryResultEntry => ({
    descriptor: semanticQueryDescriptor("semantic:sink:m1", {
      queryText: "q",
      threshold01: 0.3,
      limit: 500,
      scope: "attached-scene",
      mode: "sink",
      sinkId: "m1",
    }),
    enabled: true,
    statuses: [],
    rows,
  });

  it("keeps only in-scene rows that pass the threshold", () => {
    const entry = entryWith([
      row("in-pass", true, true),
      row("in-fail", true, false),
      row("out-pass", false, true),
      row("out-fail", false, false),
    ]);

    expect(sinkMembership(entry).map((r) => r.nodeId)).toEqual(["in-pass"]);
  });

  it("returns an empty array when no row is both in-scene and passing", () => {
    expect(sinkMembership(entryWith([row("out-pass", false, true)]))).toEqual([]);
  });
});

// The physics-only signed map: positive = captured, negative = scored-but-rejected (absolute
// rejection depth), absent = unscored/out-of-scene. Membership recomputed at read time.
describe("signedInfluenceBySink (SK2)", () => {
  beforeEach(() => {
    queryResultRegistry.clear();
  });

  const entryWith = (
    rows: SemanticQueryResultRow[],
    threshold01 = 0.4
  ): SemanticQueryResultEntry => ({
    descriptor: semanticQueryDescriptor("semantic:sink:sk2", {
      queryText: "q",
      threshold01,
      limit: 500,
      scope: "attached-scene",
      mode: "sink",
      sinkId: "sk2",
    }),
    enabled: true,
    statuses: [],
    rows,
  });

  const row = (
    nodeId: string,
    score: number,
    inScene: boolean,
    passesThreshold: boolean
  ): SemanticQueryResultRow => ({
    queryId: "semantic:sink:sk2",
    sourceId: "s1",
    nodeId,
    score,
    rank: 1,
    inScene,
    passesThreshold,
  });

  // threshold01 = 0.4; maxScore among passing = 0.9.
  const fixture = () =>
    entryWith([
      row("hit", 0.9, true, true), // positive → 1
      row("mid", 0.5, true, true), // positive → (0.5-0.4)/(0.9-0.4) = 0.2
      row("near", 0.35, true, false), // negative → -clamp(0.05/0.4)= -0.125
      row("far", 0.0, true, false), // negative → -clamp(0.4/0.4)= -1
      row("ghost", 0.5, false, true), // out-of-scene → absent
    ]);

  it("positive branch matches influenceBySink exactly", () => {
    const entries = { "semantic:sink:sk2": fixture() };
    const positive = influenceBySink(entries).get("sk2")!;
    const signed = signedInfluenceBySink(entries).get("sk2")!;
    for (const [nodeId, value] of positive) {
      expect(signed.get(nodeId)).toBe(value);
    }
    // signed carries no EXTRA positive keys beyond influenceBySink's members.
    const signedPositives = [...signed].filter(([, v]) => v > 0).map(([k]) => k);
    expect(new Set(signedPositives)).toEqual(new Set([...positive.keys()]));
  });

  it("sub-threshold rows encode as negative absolute rejection depth", () => {
    const signed = signedInfluenceBySink({ "semantic:sink:sk2": fixture() }).get("sk2")!;
    expect(signed.get("near")).toBeCloseTo(-0.125);
    expect(signed.get("far")).toBe(-1);
  });

  it("never emits values in (-0.05, 0) — the reserved dead zone", () => {
    const signed = signedInfluenceBySink({ "semantic:sink:sk2": fixture() }).get("sk2")!;
    for (const value of signed.values()) {
      expect(value <= -0.05 || value > 0).toBe(true);
    }
  });

  it("out-of-scene rows are absent, not negative", () => {
    const signed = signedInfluenceBySink({ "semantic:sink:sk2": fixture() }).get("sk2")!;
    expect(signed.has("ghost")).toBe(false);
  });

  it("recomputes membership from score vs threshold01 at read time, NOT row.passesThreshold", () => {
    // Stale flags: 'stale' scores well above threshold but is flagged failing;
    // 'stalerej' scores below threshold but is flagged passing. The live score wins.
    const entry = entryWith([
      row("stale", 0.9, true, false), // stale-failing → must be POSITIVE
      row("stalerej", 0.1, true, true), // stale-passing → must be NEGATIVE
    ]);
    const signed = signedInfluenceBySink({ "semantic:sink:sk2": entry }).get("sk2")!;
    expect(signed.get("stale")).toBeGreaterThan(0);
    expect(signed.get("stalerej")).toBeLessThan(0);
  });
});

// Physics influence must be byte-identical whether `influenceBySink` walks the private store
// rows or reads scores from the unified `queryResultRegistry` record.
describe("influenceBySink parity (SU3 characterization)", () => {
  beforeEach(() => {
    useSemanticQueryResultStore.getState().clear();
    queryResultRegistry.clear();
  });

  it("remaps [threshold01…maxScore]→[0…1] over the sink's scored record", () => {
    const descriptor = semanticQueryDescriptor("semantic:sink:su3", {
      queryText: "capital city",
      threshold01: 0.3,
      limit: 500,
      scope: "attached-scene",
      mode: "sink",
      sinkId: "su3",
    });
    const store = useSemanticQueryResultStore.getState();
    // Building via the store registers the scored record at the canonical `named:sink:su3`
    // id, so the registry-read path is exercised.
    store.upsertDescriptor(descriptor, true);
    store.setRows(
      descriptor.id,
      [
        {
          queryId: descriptor.id,
          sourceId: "s1",
          nodeId: "A",
          score: 0.9,
          rank: 1,
          inScene: true,
          passesThreshold: true,
        },
        {
          queryId: descriptor.id,
          sourceId: "s1",
          nodeId: "B",
          score: 0.5,
          rank: 2,
          inScene: true,
          passesThreshold: true,
        },
        {
          queryId: descriptor.id,
          sourceId: "s1",
          nodeId: "C",
          score: 0.2,
          rank: 3,
          inScene: true,
          passesThreshold: false, // 0.2 < threshold 0.3
        },
      ],
      [],
    );

    const influence = influenceBySink(
      useSemanticQueryResultStore.getState().entries
    ).get("su3");

    // maxScore over passing rows = 0.9; threshold01 = 0.3.
    expect(influence?.get("A")).toBe(1); // (0.9-0.3)/(0.9-0.3) = 1
    expect(influence?.get("B")).toBeCloseTo(0.2 / 0.6); // (0.5-0.3)/(0.9-0.3) = 0.333…
    expect(influence?.has("C")).toBe(false); // below threshold → excluded
  });
});
