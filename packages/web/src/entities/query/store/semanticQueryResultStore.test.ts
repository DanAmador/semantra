import { beforeEach, describe, expect, it } from "vitest";

import {
  deriveSinkResultDisplay,
  useSemanticQueryResultStore,
} from "./semanticQueryResultStore";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { byQueryResult } from "@/entities/query/model/derivedQuery";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import type {
  SemanticQueryProjectStatus,
  SemanticQueryResultEntry,
  SemanticQueryResultRow,
} from "@/entities/query/model/semanticQuery";
import { resolveSource } from "@/features/scene/derivation/pipelineResolver";


// The `byQueryResult` branch of resolveSource never dereferences the graph, so a
// stub brain is enough to exercise the registry-resolution seam.
const STUB_BRAIN = { graph: null } as never;

const descriptor = {
  id: "semantic:sink:q1",
  source: "scene",
  params: {
    kind: "semantic",
    queryText: "country",
    threshold01: 0.35,
    limit: 500,
    scope: "attached-scene",
    mode: "sink",
    sinkId: "q1",
  },
} as never;

describe("semanticQueryResultStore identity contract", () => {
  beforeEach(() => {
    useSemanticQueryResultStore.getState().clear();
  });

  it("setRows produces a new entries object identity (drives zustand subscribers)", () => {
    const store = useSemanticQueryResultStore;
    store.getState().upsertDescriptor(descriptor);
    const before = store.getState().entries;

    store.getState().setRows(
      "semantic:sink:q1",
      [
        {
          queryId: "semantic:sink:q1",
          sourceId: "s1",
          nodeId: "s1:n1",
          score: 0.9,
          rank: 1,
          inScene: true,
          passesThreshold: true,
        } as never,
      ],
      [{ sourceId: "s1", status: "ready" } as never],
    );

    const after = store.getState().entries;
    expect(after).not.toBe(before);
    expect(after["semantic:sink:q1"]?.rows).toHaveLength(1);
  });

  it("setThreshold produces a new entries object identity", () => {
    const store = useSemanticQueryResultStore;
    store.getState().upsertDescriptor(descriptor);
    const before = store.getState().entries;
    store.getState().setThreshold("semantic:sink:q1", 0.5);
    expect(store.getState().entries).not.toBe(before);
  });

  // The scored record must sit at the canonical result id (`named:sink:<id>`), not the
  // private descriptor id, or `byQueryResult(@sink).minScore` reaches a scoreless record.
  it("SU1: byQueryResult(@sink).minScore filters against the sink's real scores", () => {
    const store = useSemanticQueryResultStore;
    store.getState().upsertDescriptor(descriptor); // descriptor.params.sinkId = "q1"
    store.getState().setRows(
      "semantic:sink:q1",
      [
        {
          queryId: "semantic:sink:q1",
          sourceId: "s1",
          nodeId: "s1:A",
          score: 0.9,
          rank: 1,
          inScene: true,
          passesThreshold: true,
        } as never,
        {
          queryId: "semantic:sink:q1",
          sourceId: "s1",
          nodeId: "s1:B",
          score: 0.4,
          rank: 2,
          inScene: true,
          passesThreshold: true,
        } as never,
      ],
      [{ sourceId: "s1", status: "ready" } as never],
    );

    // The id an `@sink` handle / sink NamedQuery resolves to.
    const canonicalResultId = "named:sink:q1";

    // The scored record lives at the canonical id, carrying per-node scores.
    const record = queryResultRegistry.get(canonicalResultId);
    expect(record?.kind).toBe("generator");
    expect(
      record?.kind === "generator" ? record.scoreByNodeId : undefined
    ).toBeDefined();

    // minScore 0.5 keeps A (0.9), drops B (0.4).
    const { nodes } = resolveSource(STUB_BRAIN, byQueryResult(canonicalResultId, 0.5));
    expect([...nodes].sort()).toEqual(["s1:A"]);
  });

  // Writes through the single `registerProducerResult` choke point, which stamps provenance.
  it("SU13: syncRegistry-written records carry stamped provenance", () => {
    const store = useSemanticQueryResultStore;
    store.getState().upsertDescriptor(descriptor);
    store.getState().setRows(
      "semantic:sink:q1",
      [
        {
          queryId: "semantic:sink:q1",
          sourceId: "s1",
          nodeId: "s1:A",
          score: 0.9,
          rank: 1,
          inScene: true,
          passesThreshold: true,
        } as never,
      ],
      [{ sourceId: "s1", status: "ready" } as never],
    );

    const record = queryResultRegistry.get("named:sink:q1");
    // The two axes are deliberately distinct: the storage `kind` is "generator"
    // (how the record is shaped — it carries per-node scores), while the
    // provenance `producerKind` is "sink" (what authored it). The producer union
    // has no "generator" arm any more; only the storage kind keeps that name.
    expect(record?.kind).toBe("generator");
    expect(record?.provenance).toEqual({ producerKind: "sink" });
  });
});

// The honest tri-state that replaces the ambiguous bare `✓ 0n`.
describe("deriveSinkResultDisplay (E5 tri-state)", () => {
  const textDescriptor = semanticQueryDescriptor("semantic:sink:q1", {
    queryText: "country",
    threshold01: 0.35,
    limit: 500,
    scope: "attached-scene",
    mode: "sink",
    sinkId: "q1",
  });

  const anchorDescriptor = semanticQueryDescriptor("semantic:sink:a1", {
    queryText: "anchor",
    threshold01: 0.35,
    limit: 500,
    scope: "attached-scene",
    mode: "sink",
    sinkId: "a1",
    anchorNodeId: "s1:Q99",
  });

  const scoredRow = (nodeId: string, pass = true): SemanticQueryResultRow => ({
    queryId: "semantic:sink:q1",
    sourceId: "s1",
    nodeId,
    score: 0.9,
    rank: 1,
    inScene: true,
    passesThreshold: pass,
  });

  const status = (
    s: SemanticQueryProjectStatus["status"],
    extra?: Partial<SemanticQueryProjectStatus>,
  ): SemanticQueryProjectStatus => ({ sourceId: "s1", status: s, ...extra });

  const entryOf = (
    over: Partial<SemanticQueryResultEntry>,
  ): SemanticQueryResultEntry => ({
    descriptor: textDescriptor,
    enabled: true,
    rows: [],
    statuses: [],
    ...over,
  });

  const NOW = 1_000_000;

  it("no entry → null (sink hasn't run)", () => {
    expect(deriveSinkResultDisplay(undefined, null, NOW)).toBeNull();
  });

  it("healthy score → scored with the passing/in-scene count", () => {
    const entry = entryOf({
      rows: [scoredRow("s1:A"), scoredRow("s1:B"), scoredRow("s1:C", false)],
      statuses: [status("ready")],
    });
    expect(deriveSinkResultDisplay(entry, null, NOW)).toEqual({
      kind: "scored",
      count: 2,
    });
  });

  it("a source whose meaning is not there yet and nothing scored → waiting, never a bare 0n", () => {
    const entry = entryOf({ rows: [], statuses: [status("waiting")] });
    expect(deriveSinkResultDisplay(entry, null, NOW)).toEqual({ kind: "waiting" });
  });

  it("waiting yields to rows another source already scored", () => {
    const entry = entryOf({ rows: [scoredRow("s2:A")], statuses: [status("waiting"), status("ready", { sourceId: "s2" })] });
    expect(deriveSinkResultDisplay(entry, null, NOW)).toEqual({ kind: "scored", count: 1 });
  });

  it("error status + no cached rows → unavailable (no host cooldown ⇒ no retryAtTs)", () => {
    const entry = entryOf({
      rows: [],
      statuses: [status("error", { error: "down", errorName: "VectorUnavailableError" })],
    });
    expect(deriveSinkResultDisplay(entry, null, NOW)).toEqual({
      kind: "unavailable",
    });
  });

  it("active host cooldown + idle (no error) + no rows → unavailable with retryAtTs", () => {
    // A cooldown gates a text sink OFF, so a fresh scope yields an idle+empty entry with
    // NO error status; the cooldown is the only signal.
    const entry = entryOf({ rows: [], statuses: [status("idle")] });
    expect(
      deriveSinkResultDisplay(entry, { untilTs: NOW + 5_000 }, NOW),
    ).toEqual({ kind: "unavailable", retryAtTs: NOW + 5_000 });
  });

  it("error status + cached rows → stale (serve last-known matches, from <date>)", () => {
    const entry = entryOf({
      rows: [scoredRow("s1:A"), scoredRow("s1:B")],
      statuses: [status("error", { errorName: "VectorUnavailableError" })],
      updatedAt: 42,
    });
    expect(deriveSinkResultDisplay(entry, null, NOW)).toEqual({
      kind: "stale",
      count: 2,
      since: 42,
    });
  });

  it("active cooldown alone marks a text sink's cached rows stale (no error needed)", () => {
    const entry = entryOf({
      rows: [scoredRow("s1:A")],
      statuses: [status("ready")],
      updatedAt: 7,
    });
    expect(
      deriveSinkResultDisplay(entry, { untilTs: NOW + 5_000 }, NOW),
    ).toEqual({ kind: "stale", count: 1, since: 7 });
  });

  it("expired cooldown (untilTs in the past) does not invalidate a healthy sink", () => {
    const entry = entryOf({ rows: [scoredRow("s1:A")], statuses: [status("ready")] });
    expect(deriveSinkResultDisplay(entry, { untilTs: NOW - 1 }, NOW)).toEqual({
      kind: "scored",
      count: 1,
    });
  });

  it("anchor sink is NOT downgraded by a host cooldown (it scores locally)", () => {
    const entry = entryOf({
      descriptor: anchorDescriptor,
      rows: [scoredRow("s1:A")],
      statuses: [status("ready")],
    });
    expect(
      deriveSinkResultDisplay(entry, { untilTs: NOW + 5_000 }, NOW),
    ).toEqual({ kind: "scored", count: 1 });
  });
});

// A failing refetch must not blank a scored sink to [].
describe("semanticQueryResultStore stale-serve (E5 §0.6)", () => {
  beforeEach(() => {
    useSemanticQueryResultStore.getState().clear();
  });

  const readyRow: SemanticQueryResultRow = {
    queryId: "semantic:sink:q1",
    sourceId: "s1",
    nodeId: "s1:A",
    score: 0.9,
    rank: 1,
    inScene: true,
    passesThreshold: true,
  };

  it("keeps the last cached rows + updatedAt when a refetch fails with error statuses", () => {
    const store = useSemanticQueryResultStore;
    store.getState().upsertDescriptor(descriptor);
    store
      .getState()
      .setRows("semantic:sink:q1", [readyRow], [
        { sourceId: "s1", status: "ready" } as never,
      ]);
    const scoredAt = store.getState().entries["semantic:sink:q1"]?.updatedAt;

    // Refetch during the outage: empty rows + an error status.
    store.getState().setRows("semantic:sink:q1", [], [
      { sourceId: "s1", status: "error", error: "down", errorName: "VectorUnavailableError" } as never,
    ]);

    const entry = store.getState().entries["semantic:sink:q1"]!;
    expect(entry.rows).toHaveLength(1); // preserved, not blanked
    expect(entry.updatedAt).toBe(scoredAt); // last-success timestamp kept
    expect(deriveSinkResultDisplay(entry, null)).toEqual({
      kind: "stale",
      count: 1,
      since: scoredAt,
    });
  });

  it("a genuine zero-match (empty rows, all-ready statuses) still blanks the sink", () => {
    const store = useSemanticQueryResultStore;
    store.getState().upsertDescriptor(descriptor);
    store
      .getState()
      .setRows("semantic:sink:q1", [readyRow], [
        { sourceId: "s1", status: "ready" } as never,
      ]);

    store.getState().setRows("semantic:sink:q1", [], [
      { sourceId: "s1", status: "ready" } as never,
    ]);

    const entry = store.getState().entries["semantic:sink:q1"]!;
    expect(entry.rows).toHaveLength(0);
    expect(deriveSinkResultDisplay(entry, null)).toEqual({
      kind: "scored",
      count: 0,
    });
  });
});
