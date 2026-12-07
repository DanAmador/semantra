import { beforeEach, describe, expect, it } from "vitest";

import { recomputeCompoundCount, useNamedQueryStore } from "./namedQueryStore";
import { useQueryRunStore } from "./queryRunStore";

import { groupFoldQueryId } from "@/entities/query/command/groupFold";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { byId, byKind, byQueryResult, inGroup } from "@/entities/query/model/derivedQuery";
import { GROUP_EFFECT_PREFIX } from "@/entities/query/model/groupingIds";
import { LIVE_GROUPING_ID, isFrozenCopy, liveGroupingQuery } from "@/entities/query/model/liveGrouping";
import {
  resultIdForNamedQuery,
  statusIsDone,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";


const pipeline = (id: string, handle: string): NamedQuery => ({
  id,
  handle,
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
});

describe("namedQueryStore", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
    useQueryRunStore.setState({ runningHandles: {} });
  });

  it("normalizes handles (lowercase, strip spaces) on upsert", () => {
    useNamedQueryStore.getState().upsert(pipeline("q1", "  Ada Neighbors  "));
    expect(useNamedQueryStore.getState().queries[0]!.handle).toBe("adaneighbors");
    expect(useNamedQueryStore.getState().byHandle("ADANEIGHBORS")?.id).toBe("q1");
  });

  it("replaces a query by id without appending duplicates", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(pipeline("q1", "a"));
    store.upsert({ ...pipeline("q1", "a"), label: "renamed" });
    expect(useNamedQueryStore.getState().queries).toHaveLength(1);
    expect(useNamedQueryStore.getState().queries[0]!.label).toBe("renamed");
  });

  it("sets a display label without changing the stable handle", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(pipeline("q1", "stablehandle"));
    store.setLabel("q1", "People near Ada");
    expect(useNamedQueryStore.getState().queries[0]).toMatchObject({
      id: "q1",
      handle: "stablehandle",
      label: "People near Ada",
    });
  });

  it("enforces unique handles — reusing a handle evicts the prior holder", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(pipeline("q1", "shared"));
    store.upsert(pipeline("q2", "shared"));
    const { queries } = useNamedQueryStore.getState();
    expect(queries).toHaveLength(1);
    expect(queries[0]!.id).toBe("q2");
    expect(useNamedQueryStore.getState().byHandle("shared")?.id).toBe("q2");
  });

  it("removes by handle and clears its status", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(pipeline("q1", "a"));
    store.setStatus("a", { state: "done", count: 3 });
    store.removeByHandle("A");
    expect(useNamedQueryStore.getState().queries).toHaveLength(0);
    expect(useNamedQueryStore.getState().status.a).toBeUndefined();
  });

  // Deleting a referenced query surfaces a dangling ref on the referencing row; no auto-repair.
  it("flags a query still referencing a just-removed query's result as an error (dangling ref)", () => {
    const store = useNamedQueryStore.getState();
    const a = pipeline("q-a", "a");
    const b: NamedQuery = {
      id: "q-b",
      handle: "b",
      producer: {
        kind: "pipeline",
        source: byQueryResult(resultIdForNamedQuery(a)),
        effectors: [],
      },
    };
    store.upsert(a);
    store.upsert(b);
    store.setStatus("b", { state: "done", count: 5 });

    store.removeByHandle("a");

    expect(useNamedQueryStore.getState().status.b).toEqual({
      error: "references deleted query @a",
    });
  });

  it("does not touch queries that do not reference the removed query", () => {
    const store = useNamedQueryStore.getState();
    const a = pipeline("q-a", "a");
    const unrelated = pipeline("q-c", "c");
    store.upsert(a);
    store.upsert(unrelated);
    store.setStatus("c", { state: "done", count: 9 });

    store.removeByHandle("a");

    expect(useNamedQueryStore.getState().status.c).toEqual({
      count: 9,
    });
  });

  it("tracks run status keyed by normalized handle (run-state in the run store)", () => {
    const store = useNamedQueryStore.getState();
    // `state: "running"` routes to the ephemeral run store and is stripped; the
    // stored status keeps only the run-state-free fields.
    store.setStatus("  Ada  ", { state: "running" });
    expect(useQueryRunStore.getState().isRunning("ada")).toBe(true);
    expect(useNamedQueryStore.getState().status.ada).toEqual({});
    store.setStatus("ada", { state: "done", count: 7 });
    expect(useQueryRunStore.getState().isRunning("ada")).toBe(false);
    expect(useNamedQueryStore.getState().status.ada).toEqual({
      count: 7,
    });
  });

  /**
   * PG4. A remote query's stored `materializations` is a respawn claim, not its
   * result set: a run whose payload was entirely already in the scene records a
   * defined-but-empty claim (DX24), and every later status write spreads that
   * empty claim forward. Re-deriving the result from it erased what the run had
   * registered, so the Scene Queries row read "done, 0 nodes" beside nodes the
   * user could see.
   */
  describe("remote result plane (PG4)", () => {
    const remote = (id: string, handle: string): NamedQuery => ({
      id,
      handle,
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "src-wd",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q1", label: "Q1" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    });

    const registerRun = (query: NamedQuery, nodeIds: string[]) => {
      queryResultRegistry.register({
        kind: "pipeline",
        resultId: resultIdForNamedQuery(query),
        nodeIds: new Set(nodeIds),
      });
    };

    beforeEach(() => {
      queryResultRegistry.clear();
    });

    it("a status write with no respawn claim leaves a live result intact", () => {
      const query = remote("lookup-1", "lookup1");
      const store = useNamedQueryStore.getState();
      store.upsert(query);
      registerRun(query, ["src-wd:Q1"]);

      store.setStatus(query.handle, { state: "done", count: 1, enabled: true, materializations: [] });

      expect([...queryResultNodeIds(resultIdForNamedQuery(query))]).toEqual(["src-wd:Q1"]);
    });

    it("a genuinely empty run stays empty", () => {
      const query = remote("lookup-2", "lookup2");
      const store = useNamedQueryStore.getState();
      store.upsert(query);
      registerRun(query, []);

      store.setStatus(query.handle, { state: "done", count: 0, enabled: true, materializations: [] });

      expect(queryResultNodeIds(resultIdForNamedQuery(query)).size).toBe(0);
    });

    it("a respawn claim still replaces the result when it has one", () => {
      const query = remote("lookup-3", "lookup3");
      const store = useNamedQueryStore.getState();
      store.upsert(query);
      registerRun(query, ["stale"]);

      store.setStatus(query.handle, {
        state: "done",
        enabled: true,
        materializations: [{ sourceId: "src-wd", payload: { nodes: [{ id: "fresh", label: "Fresh", type: "Thing" }], links: [] } }],
      });

      expect([...queryResultNodeIds(resultIdForNamedQuery(query))]).toEqual(["fresh"]);
    });

    it("toggling the query off still clears its result", () => {
      const query = remote("lookup-4", "lookup4");
      const store = useNamedQueryStore.getState();
      store.upsert(query);
      registerRun(query, ["src-wd:Q1"]);

      store.setStatus(query.handle, { enabled: false, materializations: [] });

      expect(queryResultNodeIds(resultIdForNamedQuery(query)).size).toBe(0);
    });

    // The real off/on cycle, in the order production runs it. Toggling off removes
    // the record outright, so on the way back on the guard has no live result to
    // protect and the empty claim registers as empty: an all-in-scene lookup's row
    // reverts to zero after any off/on cycle. That is consistent with the scene
    // rather than a lie — `despawn` really did remove those nodes, because
    // `runNamedQuery` spawns the whole payload under this query id while recording
    // an empty claim (the latent respawn bug filed off this card). What is pinned
    // here is that consistency, and that the enable path never *invents* a result.
    it("an off/on toggle drops an all-in-scene run's result, matching the despawn", () => {
      const query = remote("lookup-5", "lookup5");
      const store = useNamedQueryStore.getState();
      store.upsert(query);
      registerRun(query, ["src-wd:Q1"]);
      store.setStatus(query.handle, { state: "done", count: 1, enabled: true, materializations: [] });
      expect([...queryResultNodeIds(resultIdForNamedQuery(query))]).toEqual(["src-wd:Q1"]);

      useNamedQueryStore.getState().setEnabled(query.id, false);
      expect(queryResultNodeIds(resultIdForNamedQuery(query)).size).toBe(0);

      useNamedQueryStore.getState().setEnabled(query.id, true);
      expect(queryResultNodeIds(resultIdForNamedQuery(query)).size).toBe(0);
    });

    // Pins the guard's second clause (`existing.size > 0`). It suppresses the
    // overwrite of a live result, never the write itself, so this helper stays the
    // writer of record for the remote result plane. Simplifying the guard to a bare
    // `if (nodeIds.size === 0) return;` would leave no record here at all.
    it("still stamps an empty record when there is no live result to protect", () => {
      const query = remote("lookup-6", "lookup6");
      const store = useNamedQueryStore.getState();
      store.upsert(query);

      store.setStatus(query.handle, { state: "done", count: 0, enabled: true, materializations: [] });

      const record = queryResultRegistry.get(resultIdForNamedQuery(query));
      expect(record).toMatchObject({
        kind: "materialization",
        materializationId: query.id,
        provenance: { producerKind: "remote", sourceId: "src-wd" },
      });
      expect(record?.nodeIds.size).toBe(0);
    });
  });

  it("setAll replaces the list and normalizes handles", () => {
    useNamedQueryStore.getState().setAll([pipeline("q1", "FOO"), pipeline("q2", "Bar")]);
    expect(useNamedQueryStore.getState().queries.map((q) => q.handle)).toEqual([
      "foo",
      "bar",
    ]);
  });

  // Children re-materialize independently of the parent on restore; `recomputeCompoundCount`
  // is the one exported helper that keeps the compound's `status.count` in sync.
  describe("recomputeCompoundCount", () => {
    // The node-menu expansion compound: a depth-0 seed lookup followed by the
    // depth-1 expand lookup around the same entity.
    const wikidataLookup = (depth: 0 | 1): NamedQuery["producer"] => ({
      kind: "remote",
      plan: {
        kind: "remote",
        connectorId: "wikidata",
        sourceId: "src-1",
        sourceName: "Wikidata",
        operation: {
          kind: "lookup",
          entity: { id: "Q1", label: "Q1" },
          depth,
          direction: "both",
          limit: LOOKUP_LIMIT_DEFAULT,
        },
      },
    });
    const seedChild: NamedQuery = {
      id: "child-seed",
      handle: "childseed",
      producer: wikidataLookup(0),
    };
    const expandChild: NamedQuery = {
      id: "child-expand",
      handle: "childexpand",
      producer: wikidataLookup(1),
    };
    const compound: NamedQuery = {
      id: "q-compound",
      handle: "compound1",
      producer: {
        kind: "compound",
        op: "union",
        children: [seedChild, expandChild],
      },
    };

    beforeEach(() => {
      queryResultRegistry.clear();
    });

    it("is a no-op (returns undefined) for a non-compound producer", () => {
      useNamedQueryStore.getState().upsert(pipeline("q1", "a"));
      const result = recomputeCompoundCount(pipeline("q1", "a"));
      expect(result).toBeUndefined();
    });

    it("excludes the seed prerequisite from a connector expansion's logical result", () => {
      useNamedQueryStore.getState().upsert(compound);

      // Children register their own result sets independently (mirrors
      // materializeStructuralResults registering under each child's own
      // resultIdForNamedQuery), with overlapping node ids across children.
      queryResultRegistry.register({
        kind: "materialization",
        resultId: resultIdForNamedQuery(seedChild),
        sourceId: "src-1",
        materializationId: seedChild.id,
        nodeIds: new Set(["n1", "n2"]),
      });
      queryResultRegistry.register({
        kind: "materialization",
        resultId: resultIdForNamedQuery(expandChild),
        sourceId: "src-1",
        materializationId: expandChild.id,
        nodeIds: new Set(["n2", "n3"]),
      });

      const result = recomputeCompoundCount(compound);

      expect(result).toBe(2); // expand only {n2, n3}; seed's n1 stays on Seed
      expect(useNamedQueryStore.getState().status.compound1).toMatchObject({
        count: 2,
      });
      expect(
        queryResultRegistry.get(resultIdForNamedQuery(compound))?.nodeIds
      ).toEqual(new Set(["n2", "n3"]));
    });

    it("preserves other status fields (e.g. enabled) already on the parent", () => {
      useNamedQueryStore.getState().upsert(compound);
      useNamedQueryStore.getState().setStatus("compound1", {
        state: "running",
        enabled: true,
      });
      queryResultRegistry.register({
        kind: "materialization",
        resultId: resultIdForNamedQuery(expandChild),
        sourceId: "src-1",
        materializationId: expandChild.id,
        nodeIds: new Set(["n1"]),
      });

      recomputeCompoundCount(compound);

      expect(useNamedQueryStore.getState().status.compound1).toMatchObject({
        count: 1,
        enabled: true,
      });
      // The parent's run was cleared as part of the recompute's done terminal.
      expect(useQueryRunStore.getState().isRunning("compound1")).toBe(false);
    });

    // The status recomputeCompoundCount writes must read as DONE: the parent carries no
    // materializations of its own, so statusIsDone must honor the count marker.
    it("produces a status that statusIsDone recognizes as done (J3)", () => {
      useNamedQueryStore.getState().upsert(compound);
      queryResultRegistry.register({
        kind: "materialization",
        resultId: resultIdForNamedQuery(seedChild),
        sourceId: "src-1",
        materializationId: seedChild.id,
        nodeIds: new Set(["n1", "n2"]),
      });

      recomputeCompoundCount(compound);

      const status = useNamedQueryStore.getState().status.compound1;
      // No materializations on the parent itself — only the count.
      expect(status?.materializations).toBeUndefined();
      expect(statusIsDone(status)).toBe(true);
    });
  });
});

describe("namedQueryStore: the Grouping enable stamp (#123 fix round 1)", () => {
  const grouping = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery => ({
    id,
    handle: id,
    producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
    ...overrides,
  });
  const seqOf = (id: string): number | undefined => {
    const producer = useNamedQueryStore.getState().queries.find((query) => query.id === id)?.producer;
    return producer?.kind === "grouping" ? producer.enabledSeq : undefined;
  };

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
  });

  it("stamps a new Grouping, and a later one higher", () => {
    useNamedQueryStore.getState().upsert(grouping("a"));
    useNamedQueryStore.getState().upsert(grouping("b"));
    expect(seqOf("a")).toBeTypeOf("number");
    expect(seqOf("b")!).toBeGreaterThan(seqOf("a")!);
  });

  it("restamps a Grouping every time it is switched back on, through setEnabled or upsert", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(grouping("a"));
    store.upsert(grouping("b"));
    store.setEnabled("a", false);
    store.setEnabled("a", true);
    expect(seqOf("a")!).toBeGreaterThan(seqOf("b")!);

    const before = seqOf("a")!;
    store.setEnabled("b", false);
    store.upsert({ ...useNamedQueryStore.getState().queries.find((query) => query.id === "b")!, enabled: true });
    expect(seqOf("b")!).toBeGreaterThan(before);
  });

  it("leaves the stamp alone on writes that don't switch a Grouping on", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(grouping("a"));
    const stamped = seqOf("a");
    store.setEnabled("a", true);
    store.setLabel("a", "renamed");
    store.upsert({ ...useNamedQueryStore.getState().queries[0]!, label: "again" });
    store.setEnabled("a", false);
    expect(seqOf("a")).toBe(stamped);
    // Pipelines are never stamped.
    store.upsert(pipeline("p", "p"));
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === "p")!.producer).not.toHaveProperty(
      "enabledSeq"
    );
  });

  it("keeps the stamp a returning line brings with it (undo of a delete)", () => {
    const store = useNamedQueryStore.getState();
    store.upsert(grouping("a"));
    const removed = useNamedQueryStore.getState().queries[0]!;
    store.upsert(grouping("b"));
    store.removeByHandle("a");
    store.upsert(removed);
    expect(seqOf("a")).toBe(removed.producer.kind === "grouping" ? removed.producer.enabledSeq : -1);
  });

  it("keeps saved stamps on hydrate, stamps unstamped lines in list order, and stamps on above them", () => {
    useNamedQueryStore.getState().setAll([
      grouping("saved", { producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true, enabledSeq: 40 } }),
      grouping("legacyA"),
      grouping("legacyB"),
    ]);
    expect(seqOf("saved")).toBe(40);
    expect(seqOf("legacyA")!).toBeGreaterThan(40);
    expect(seqOf("legacyB")!).toBeGreaterThan(seqOf("legacyA")!);
    useNamedQueryStore.getState().upsert(grouping("fresh"));
    expect(seqOf("fresh")!).toBeGreaterThan(seqOf("legacyB")!);
  });
});

describe("namedQueryStore: a reference to the live Group by freezes a copy (scene-chrome R16)", () => {
  const live = () => liveGroupingQuery({ keys: [{ kind: "folder" }] }, new Set());
  const hideOf = (id: string, group: string): NamedQuery => ({
    id,
    handle: id.replace(/[^a-z]/g, ""),
    origin: "user",
    action: "hide",
    target: "nodes",
    producer: { kind: "pipeline", source: inGroup(LIVE_GROUPING_ID, group), effectors: [] },
  });
  const queries = () => useNamedQueryStore.getState().queries;

  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  it("stores a frozen copy and the query pointing at it in one write, and reuses the copy next time", () => {
    useNamedQueryStore.getState().upsert(live());
    let writes = 0;
    const stop = useNamedQueryStore.subscribe(() => (writes += 1));
    useNamedQueryStore.getState().upsert(hideOf("hide-a", "src"));
    stop();
    expect(writes).toBe(1);
    const copies = queries().filter((query) => isFrozenCopy(query));
    expect(copies).toHaveLength(1);
    const stored = queries().find((query) => query.id === "hide-a")!;
    expect(stored.producer).toMatchObject({ source: { kind: "inGroup", grouping: copies[0]!.id, group: "src" } });
    expect(copies[0]!.producer).toMatchObject({ arrange: false, outline: false });

    useNamedQueryStore.getState().upsert(hideOf("hide-b", "docs"));
    expect(queries().filter((query) => isFrozenCopy(query))).toHaveLength(1);
    expect(queries().find((query) => query.id === "hide-b")!.producer).toMatchObject({
      source: { grouping: copies[0]!.id },
    });
  });

  it("leaves the live line itself, and a write while there is no live line, as they are", () => {
    useNamedQueryStore.getState().upsert(hideOf("hide-a", "src"));
    expect(queries()).toHaveLength(1);
    expect(queries()[0]!.producer).toMatchObject({ source: { grouping: LIVE_GROUPING_ID } });
    useNamedQueryStore.getState().upsert(live());
    expect(queries().filter((query) => isFrozenCopy(query))).toHaveLength(0);
  });

  it("upsertMany writes every query and the removals in one write, freezing as upsert does", () => {
    useNamedQueryStore.getState().upsert(live());
    useNamedQueryStore.getState().upsert(pipeline("old", "old"));
    let writes = 0;
    const stop = useNamedQueryStore.subscribe(() => (writes += 1));
    useNamedQueryStore.getState().upsertMany([hideOf("hide-a", "src"), hideOf("hide-b", "docs")], ["old"]);
    stop();
    expect(writes).toBe(1);
    expect(queries().some((query) => query.id === "old")).toBe(false);
    expect(queries().filter((query) => isFrozenCopy(query))).toHaveLength(1);
    expect(queries().filter((query) => query.action === "hide")).toHaveLength(2);
  });

  // Final review F14: the other reference kinds, at the store's seam.
  it("freezes a byQueryResult on the live line's result: it reads the copy's result", () => {
    useNamedQueryStore.getState().upsert(live());
    useNamedQueryStore.getState().upsert({
      id: "lens",
      handle: "lens",
      origin: "user",
      producer: { kind: "pipeline", source: byQueryResult(resultIdForNamedQuery(live())), effectors: [] },
    });
    const [copy] = queries().filter((query) => isFrozenCopy(query));
    expect(copy).toBeDefined();
    expect(queries().find((query) => query.id === "lens")!.producer).toMatchObject({
      source: { kind: "byQueryResult", queryId: resultIdForNamedQuery(copy!) },
    });
  });

  it("freezes a Group highlight: its parent becomes the copy", () => {
    useNamedQueryStore.getState().upsert(live());
    useNamedQueryStore.getState().upsert({
      id: `${GROUP_EFFECT_PREFIX.highlight}${LIVE_GROUPING_ID}:src`,
      handle: "highlightsrc",
      origin: "user",
      action: "highlight",
      parentId: LIVE_GROUPING_ID,
      producer: { kind: "pipeline", source: byId(["a"]), effectors: [] },
    });
    const [copy] = queries().filter((query) => isFrozenCopy(query));
    expect(copy).toBeDefined();
    expect(queries().find((query) => query.action === "highlight")!.parentId).toBe(copy!.id);
  });

  it("leaves a fold on the live line where it is: its parent is not a reference, and no copy is made", () => {
    useNamedQueryStore.getState().upsert(live());
    useNamedQueryStore.getState().upsert({
      id: groupFoldQueryId(LIVE_GROUPING_ID),
      handle: "folded",
      origin: "user",
      action: "hide",
      parentId: LIVE_GROUPING_ID,
      producer: { kind: "pipeline", source: byKind("part"), effectors: [] },
    });
    expect(queries().filter((query) => isFrozenCopy(query))).toHaveLength(0);
    expect(queries().find((query) => query.handle === "folded")).toMatchObject({
      id: groupFoldQueryId(LIVE_GROUPING_ID),
      parentId: LIVE_GROUPING_ID,
    });
  });

  it("upsertMany with nothing to change writes nothing", () => {
    useNamedQueryStore.getState().upsert(pipeline("q1", "a"));
    const before = useNamedQueryStore.getState();
    useNamedQueryStore.getState().upsertMany([pipeline("q1", "a")], ["nothing-here"]);
    expect(useNamedQueryStore.getState()).toBe(before);
  });
});
