import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import type { QuerySequence } from "@/entities/query/model/querySequence";

const calls: string[] = [];
const setStructuralEnabled = vi.fn(async (id: string, enabled: boolean) => {
  calls.push(`${enabled ? "enable" : "disable"}:${id}`);
  const query = queries.find((q) => q.id === id);
  if (query) query.enabled = enabled;
});
const retryNamedQuery = vi.fn(async (id: string) => {
  calls.push(`retry:${id}`);
  const query = queries.find((q) => q.id === id);
  if (query) query.enabled = true;
});

vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: (id: string, enabled: boolean) => setStructuralEnabled(id, enabled),
}));
vi.mock("@/features/scene/query-explorer/restoreScene", () => ({
  retryNamedQuery: (id: string) => retryNamedQuery(id),
}));

let queries: Array<Partial<NamedQuery> & { id: string; handle: string }> = [];
let status: Record<string, NamedQueryStatus> = {};

vi.mock("@/entities/query/store/namedQueryStore", () => ({
  useNamedQueryStore: {
    getState: () => ({
      byHandle: (handle: string) => queries.find((q) => q.handle === handle),
      status,
    }),
  },
}));

const applyGroupingToLive = vi.fn((line: { handle: string }) => {
  calls.push(`apply:${line.handle}`);
});
vi.mock("@/entities/query/command/groupingCommands", () => ({
  applyGroupingToLive: (line: { handle: string }) => applyGroupingToLive(line),
}));

const setDimensionality = vi.fn();
vi.mock("@/shared/store/simulationConfigStore", () => ({
  useSimulationConfigStore: { getState: () => ({ setDimensionality }) },
}));
const applyPreset = vi.fn();
vi.mock("@/features/scene/graph/simulation/state/simulationStore", () => ({
  useSimulationStore: { getState: () => ({ applyPreset }) },
}));
const setShowEdgeLabelsOnHover = vi.fn();
vi.mock("@/shared/store/labelStore", () => ({
  useLabelStore: { getState: () => ({ setShowEdgeLabelsOnHover }) },
}));

let nodeIdsByHandle: Record<string, string[]> = {};
const compoundResultNodeIds = vi.fn(
  (query: { handle: string }, _statusByHandle: unknown) => nodeIdsByHandle[query.handle] ?? []
);
vi.mock("@/entities/query/lib/compoundResultNodeIds", () => ({
  compoundResultNodeIds: (query: { handle: string }, statusByHandle: unknown) =>
    compoundResultNodeIds(query, statusByHandle),
}));

const claimFrameRequest = vi.fn((_ids: readonly string[]) => vi.fn());
vi.mock("@/features/scene/camera/resultFraming", () => ({
  claimFrameRequest: (ids: readonly string[]) => claimFrameRequest(ids),
  // Pass-through: the ownership mechanics (depth counting, cancellation,
  // overlap) are covered end to end in `resultFraming.test.ts`; this file
  // only needs `goToBlock`'s own reconcile logic to still run underneath it.
  withBlockFramingOwnership: (run: () => Promise<unknown>) => run(),
}));

const { goToBlock, __resetPlayerTokenForTest } = await import("./sequencePlayer");

const remote = (id: string, handle: string, enabled?: boolean) => ({
  id,
  handle,
  enabled,
  // Cast: the real `RemoteProducer` also requires a `plan`, which nothing under
  // test reads (only `producer.kind` is ever inspected). A minimal literal keeps
  // the mock focused instead of fabricating an unused `RemoteQueryPlan`.
  producer: { kind: "remote" as const } as NamedQuery["producer"],
});

const sequence: QuerySequence = {
  id: "s1",
  title: "Arc",
  blocks: [
    { id: "b0", enables: ["a"] },
    { id: "b1", enables: ["a", "b"] },
    { id: "b2", enables: ["b"] },
  ],
};

describe("goToBlock", () => {
  beforeEach(() => {
    calls.length = 0;
    setStructuralEnabled.mockClear();
    retryNamedQuery.mockClear();
    applyGroupingToLive.mockClear();
    setDimensionality.mockClear();
    setShowEdgeLabelsOnHover.mockClear();
    applyPreset.mockClear();
    compoundResultNodeIds.mockClear();
    claimFrameRequest.mockClear();
    nodeIdsByHandle = {};
    __resetPlayerTokenForTest();
    queries = [remote("qa", "a", true), remote("qb", "b", true), remote("qc", "c", true)];
    status = {
      a: { materializations: [{ sourceId: "s", payload: {} as never }] },
      b: { materializations: [{ sourceId: "s", payload: {} as never }] },
      c: { materializations: [{ sourceId: "s", payload: {} as never }] },
    };
  });

  it("shrinks before it grows so peak node count stays bounded", async () => {
    queries = [remote("qa", "a", true), remote("qb", "b", false)];
    await goToBlock(sequence, 2); // target {b}: disable a, enable b
    expect(calls).toEqual(["disable:qa", "enable:qb"]);
  });

  it("orders disable-then-enable even when universe order runs opposite to target", async () => {
    // The case above uses universe ["a","b"] against target {b}, which a naive
    // single-pass loop (`for handle of universe: target.has(handle) ? enable :
    // disable`) would ALSO emit as ["disable:qa","enable:qb"] -- so it can't
    // catch a regression away from two-phase reconciliation. Here the universe
    // is inverted relative to the target ["b","a"], so a merged single-pass loop
    // would emit enable before disable ["enable:qb","disable:qa"], while the real
    // two-phase reconciler still shrinks fully before it grows. This is the case
    // that fails if the two loops are ever merged into one.
    const invertedSequence: QuerySequence = {
      id: "s2",
      title: "Inverted",
      blocks: [
        { id: "x", enables: ["b"] },
        { id: "y", enables: ["a"] },
      ],
    };
    queries = [remote("qa", "a", true), remote("qb", "b", false)];
    await goToBlock(invertedSequence, 0); // target {b}; sequenceUniverse yields ["b","a"]
    expect(calls).toEqual(["disable:qa", "enable:qb"]);
  });

  it("never touches a handle outside the sequence universe", async () => {
    // `c` is enabled and is NOT mentioned by any block. Scrubbing must leave the
    // visitor's own query exactly as it was.
    await goToBlock(sequence, 0);
    expect(calls.some((c) => c.endsWith(":qc"))).toBe(false);
    expect(queries.find((q) => q.id === "qc")!.enabled).toBe(true);
  });

  it("skips a handle with no matching query instead of throwing", async () => {
    queries = [remote("qa", "a", true)];
    const result = await goToBlock(sequence, 1); // wants a and b; b is gone
    expect(result.missingHandles).toEqual(["b"]);
    expect(result.failedHandles).toEqual([]);
  });

  it("detects a failed materialization by reading status.error, not a resolved await", async () => {
    // dispatchQuery swallows every error and resolves normally, so an awaited
    // setStructuralEnabled that succeeds proves nothing about the fetch.
    queries = [remote("qa", "a", false)];
    status = { a: { error: "Restore failed" } };
    const result = await goToBlock({ ...sequence, blocks: [{ id: "b0", enables: ["a"] }] }, 0);
    expect(result.failedHandles).toEqual(["a"]);
  });

  it("recovers a previously-failed handle through retryNamedQuery, not respawn", async () => {
    // An error status has NO materializations, so setStructuralEnabled's status-present
    // branch would respawn over an empty array and never fetch (correction C4).
    queries = [remote("qa", "a", false)];
    status = { a: { error: "Restore failed" } };
    await goToBlock({ ...sequence, blocks: [{ id: "b0", enables: ["a"] }] }, 0);
    expect(calls).toEqual(["retry:qa"]);
    expect(setStructuralEnabled).not.toHaveBeenCalledWith("qa", true);
  });

  it("respawns from cache when materializations are present", async () => {
    queries = [remote("qa", "a", false)];
    await goToBlock({ ...sequence, blocks: [{ id: "b0", enables: ["a"] }] }, 0);
    expect(calls).toEqual(["enable:qa"]);
    expect(retryNamedQuery).not.toHaveBeenCalled();
  });

  it("respawns a compound from its child's cache, not its own (never-materialized) status", async () => {
    // Correction C4: a compound's children materialize under their OWN handles,
    // never the parent's (structuralQueryControls.ts:53-63 respawns children).
    // The parent handle here carries NO materializations at all; only the child
    // does. If `hasCachedPayload` ever checked the parent's own status instead of
    // the compound branch, this would look uncached and force a needless
    // `retryNamedQuery` refetch instead of a cheap respawn.
    const child: NamedQuery = {
      id: "child1",
      handle: "child",
      // Cast: only `producer.kind` is ever inspected, same rationale as `remote()`
      // above -- a minimal literal keeps the mock focused instead of fabricating
      // an unused `RemoteQueryPlan`.
      producer: { kind: "remote" as const } as NamedQuery["producer"],
    };
    queries = [
      {
        id: "qcompound",
        handle: "p",
        enabled: false,
        producer: { kind: "compound" as const, op: "union" as const, children: [child] },
      },
    ];
    status = { child: { materializations: [{ sourceId: "s", payload: {} as never }] } };
    await goToBlock({ ...sequence, blocks: [{ id: "b0", enables: ["p"] }] }, 0);
    expect(calls).toEqual(["enable:qcompound"]);
    expect(retryNamedQuery).not.toHaveBeenCalled();
  });

  it("abandons an older run when a newer jump supersedes it", async () => {
    queries = [remote("qa", "a", false), remote("qb", "b", false)];
    const older = goToBlock(sequence, 1);
    const newer = goToBlock(sequence, 0);
    const [olderResult] = await Promise.all([older, newer]);
    expect(olderResult.superseded).toBe(true);
    // The older run must stop issuing levers the instant it notices it's stale:
    // it gets as far as enabling "a" (the handle both runs agree on), then checks
    // the token before touching "b" and abandons, so "enable:qb" never fires.
    expect(calls).toEqual(["enable:qa"]);
  });

  it("applies only the view fields that are PRESENT", async () => {
    await goToBlock(
      { ...sequence, blocks: [{ id: "b0", enables: ["a"], view: { dimensionality: 2 } }] },
      0,
    );
    expect(setDimensionality).toHaveBeenCalledWith(2);
    expect(setShowEdgeLabelsOnHover).not.toHaveBeenCalled();
    expect(applyPreset).not.toHaveBeenCalled();
  });

  it("switches to the block's layout once its queries are on", async () => {
    queries = [remote("qa", "a", false)];
    await goToBlock({ ...sequence, blocks: [{ id: "b0", enables: ["a"], view: { layout: "tree" } }] }, 0);
    expect(applyPreset).toHaveBeenCalledWith("tree");
    // After the grow loop: Tree arranges by a Grouping, which must be on already.
    expect(setStructuralEnabled).toHaveBeenCalledWith("qa", true);
    expect(applyPreset.mock.invocationCallOrder[0]).toBeGreaterThan(
      setStructuralEnabled.mock.invocationCallOrder.at(-1)!,
    );
  });

  // A block can come from a shared document: only the user-facing presets are honoured.
  it("ignores a layout that is not a user-facing preset", async () => {
    await goToBlock(
      { ...sequence, blocks: [{ id: "b0", enables: ["a"], view: { layout: "draft" as never } }] },
      0,
    );
    expect(applyPreset).not.toHaveBeenCalled();
  });

  describe("Grouping lines (scene-chrome R24, CR8)", () => {
    const grouping = (id: string, handle: string, enabled?: boolean) => ({
      id,
      handle,
      enabled,
      producer: { kind: "grouping" as const, keys: [{ kind: "folder" as const }] } as NamedQuery["producer"],
    });

    it("applies a Grouping handle the Block enables to the live Group by, not by enabling the line", async () => {
      queries = [grouping("gA", "groupfolder", false)];
      const result = await goToBlock({ id: "s", title: "S", blocks: [{ id: "b0", enables: ["groupfolder"] }] }, 0);
      expect(applyGroupingToLive).toHaveBeenCalledTimes(1);
      expect(applyGroupingToLive).toHaveBeenCalledWith(queries[0]);
      expect(setStructuralEnabled).not.toHaveBeenCalled();
      expect(retryNamedQuery).not.toHaveBeenCalled();
      expect(queries[0]!.enabled).toBe(false);
      expect(result.missingHandles).toEqual([]);
      expect(result.failedHandles).toEqual([]);
    });

    it("applies the copy even when the line is already on and healthy: the live Group by is what moves", async () => {
      queries = [grouping("gA", "groupfolder", true)];
      await goToBlock({ id: "s", title: "S", blocks: [{ id: "b0", enables: ["groupfolder"] }] }, 0);
      expect(applyGroupingToLive).toHaveBeenCalledTimes(1);
    });

    it("never switches a Grouping line off when a Block leaves it out", async () => {
      queries = [remote("qa", "a", true), grouping("gA", "groupfolder", true)];
      const two: QuerySequence = {
        id: "s",
        title: "S",
        blocks: [
          { id: "b0", enables: ["a", "groupfolder"] },
          { id: "b1", enables: ["a"] },
        ],
      };
      await goToBlock(two, 1);
      expect(calls).toEqual([]);
      expect(queries.find((q) => q.id === "gA")!.enabled).toBe(true);
      expect(applyGroupingToLive).not.toHaveBeenCalled();
    });

    it("applies copy A then copy B as the Blocks are visited, in query order within a Block", async () => {
      queries = [grouping("gA", "groupa", false), grouping("gB", "groupb", false)];
      const arc: QuerySequence = {
        id: "s",
        title: "S",
        blocks: [
          { id: "b0", enables: ["groupa"] },
          { id: "b1", enables: ["groupb"] },
        ],
      };
      await goToBlock(arc, 0);
      await goToBlock(arc, 1);
      expect(calls).toEqual(["apply:groupa", "apply:groupb"]);
      expect(queries.map((q) => q.enabled)).toEqual([false, false]);
    });

    it("leaves the Group by alone for a Block that names no Grouping", async () => {
      queries = [remote("qa", "a", false), grouping("gA", "groupa", true)];
      await goToBlock({ id: "s", title: "S", blocks: [{ id: "b0", enables: ["a"] }] }, 0);
      expect(applyGroupingToLive).not.toHaveBeenCalled();
    });

    it("applies the Grouping in the grow loop, so a Tree layout finds it before applyBlockView", async () => {
      queries = [grouping("gA", "groupa", false)];
      await goToBlock(
        { id: "s", title: "S", blocks: [{ id: "b0", enables: ["groupa"], view: { layout: "tree" } }] },
        0,
      );
      expect(applyGroupingToLive.mock.invocationCallOrder[0]).toBeLessThan(applyPreset.mock.invocationCallOrder[0]!);
    });
  });

  describe("block-entry framing (task 09: F07 — blocks land under panels/off-screen)", () => {
    it("frames the union of the block's queries' own result node ids, derived — never persisted", async () => {
      nodeIdsByHandle = { a: ["n1", "n2"], b: ["n2", "n3"] };
      await goToBlock(sequence, 1); // block b1 enables ["a", "b"]

      expect(claimFrameRequest).toHaveBeenCalledTimes(1);
      expect(new Set(claimFrameRequest.mock.calls[0][0])).toEqual(
        new Set(["n1", "n2", "n3"])
      );
    });

    it("does not frame when the block's queries have no materialized nodes yet", async () => {
      nodeIdsByHandle = {};
      await goToBlock(sequence, 0);
      expect(claimFrameRequest).not.toHaveBeenCalled();
    });

    it("claims a fresh frame request for each block jump (claimFrameRequest itself owns cancelling the prior one)", async () => {
      // Cancellation of a still-pending PRIOR request is `claimFrameRequest`'s
      // own job now (the shared slot in `resultFraming.ts`, fix round 1
      // finding 4) — covered end to end in `resultFraming.test.ts`. This test
      // only needs to confirm `goToBlock` claims once per jump.
      nodeIdsByHandle = { a: ["n1"], b: ["n2"] };

      await goToBlock(sequence, 0); // enables ["a"]
      expect(claimFrameRequest).toHaveBeenCalledTimes(1);
      expect(claimFrameRequest).toHaveBeenCalledWith(["n1"]);

      await goToBlock(sequence, 2); // enables ["b"]
      expect(claimFrameRequest).toHaveBeenCalledTimes(2);
      expect(claimFrameRequest).toHaveBeenCalledWith(["n2"]);
    });

    it("does not frame an out-of-range block index", async () => {
      await goToBlock(sequence, 99);
      expect(claimFrameRequest).not.toHaveBeenCalled();
    });

    it("does not frame when a newer jump supersedes this run before it finishes", async () => {
      nodeIdsByHandle = { a: ["n1"], b: ["n2"] };
      queries = [remote("qa", "a", false), remote("qb", "b", false)];
      const older = goToBlock(sequence, 1);
      const newer = goToBlock(sequence, 0);
      await Promise.all([older, newer]);

      // Only the newer (winning) run's block should ever get framed.
      expect(claimFrameRequest).toHaveBeenCalledTimes(1);
      expect(claimFrameRequest).toHaveBeenCalledWith(["n1"]);
    });
  });
});
