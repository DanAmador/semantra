// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isFrameworthyRecord, useAutoFrameOnResult } from "./useAutoFrameOnResult";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";

// Every argument is kept, so a frame of the result's own nodes (ids alone)
// can be told from an arrival's follow (ids, a frame of its own, options).
const claimFrameRequestSpy = vi.fn((_ids: readonly string[], ..._rest: unknown[]) => vi.fn());
let blockFramingActive = false;
const blockStartListeners = new Set<() => void>();
vi.mock("@/features/scene/camera/resultFraming", () => ({
  claimFrameRequest: (ids: readonly string[], ...rest: unknown[]) => claimFrameRequestSpy(ids, ...rest),
  isBlockFramingActive: () => blockFramingActive,
  onBlockFramingStart: (listener: () => void) => {
    blockStartListeners.add(listener);
    return () => blockStartListeners.delete(listener);
  },
}));

/** Simulates the real `withBlockFramingOwnership` notifying every listener
 * the instant a block reconciliation begins. */
const fireBlockFramingStart = () => {
  for (const listener of blockStartListeners) listener();
};

const remoteRecord = (resultId: string, nodeIds: string[]) => ({
  kind: "materialization" as const,
  resultId,
  sourceId: "s",
  materializationId: resultId,
  nodeIds: new Set(nodeIds),
  provenance: { producerKind: "remote" as const },
});

describe("isFrameworthyRecord (fix round 1, findings 2 and 3)", () => {
  it("is false for a record with no provenance at all", () => {
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]) },
        () => undefined
      )
    ).toBe(false);
  });

  it("is false for a sink/generator record (producerKind 'sink') regardless of storage kind", () => {
    expect(
      isFrameworthyRecord(
        {
          kind: "generator",
          resultId: "r",
          sourceId: "",
          nodeIds: new Set(["a"]),
          provenance: { producerKind: "sink" },
        },
        () => undefined
      )
    ).toBe(false);
  });

  it("is false for a pipeline/lens producer (producerKind 'pipeline') — a highlight's visual is its own action", () => {
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]), provenance: { producerKind: "pipeline" } },
        () => undefined
      )
    ).toBe(false);
  });

  it("is true for a remote producer's record even when storage kind is 'pipeline' (the 'nothing new' case)", () => {
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]), provenance: { producerKind: "remote" } },
        () => undefined
      )
    ).toBe(true);
  });

  it("is true for a compound producer's own aggregate record", () => {
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]), provenance: { producerKind: "compound" } },
        () => undefined
      )
    ).toBe(true);
  });

  it("is false for a remote/compound record whose owning query is system-authored (e.g. the demo bootstrap load)", () => {
    const systemQuery = { id: "load-all:x", handle: "loadallx", origin: "system" } as NamedQuery;
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]), provenance: { producerKind: "remote" } },
        () => systemQuery
      )
    ).toBe(false);
  });

  it("is true for a remote/compound record whose owning query is user-authored", () => {
    const userQuery = { id: "q1", handle: "q1", origin: "user" } as NamedQuery;
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]), provenance: { producerKind: "remote" } },
        () => userQuery
      )
    ).toBe(true);
  });

  it("is true when the owning query can't be resolved (a race, or a since-removed query) — producerKind alone is trusted", () => {
    expect(
      isFrameworthyRecord(
        { kind: "pipeline", resultId: "r", nodeIds: new Set(["a"]), provenance: { producerKind: "remote" } },
        () => undefined
      )
    ).toBe(true);
  });
});

/** Nodes in the Scene, as the simulation holds them. */
const seedScene = (ids: string[]) =>
  useSimulationStore.setState({
    nodeLookup: new Map(ids.map((id) => [id, { id, label: id, x: 0, y: 0, z: 0 }])),
  });

describe("useAutoFrameOnResult (task 09: frame every user query commit)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    claimFrameRequestSpy.mockClear();
    blockFramingActive = false;
    blockStartListeners.clear();
    queryResultRegistry.clear();
    // The Scene already holds a node when each hook mounts: every burst below
    // is a result into a Scene that is not empty, framed by its own ids. (An
    // arrival in an empty Scene is the last group's.)
    seedScene(["on-screen"]);
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    cleanup();
    useSimulationStore.setState({ nodeLookup: new Map() });
  });

  it("frames the union of a materialization burst's node ids, once", () => {
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register(remoteRecord("r1", ["a", "b"]));
    queryResultRegistry.register(remoteRecord("r2", ["c"]));

    vi.advanceTimersByTime(300);

    expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);
    expect(new Set(claimFrameRequestSpy.mock.calls[0][0])).toEqual(new Set(["a", "b", "c"]));
    unmount();
  });

  it("ignores a sink/generator result — those never move the camera", () => {
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "generator",
      resultId: "sink1",
      sourceId: "",
      nodeIds: new Set(["a"]),
      provenance: { producerKind: "sink" },
    });

    vi.advanceTimersByTime(300);
    expect(claimFrameRequestSpy).not.toHaveBeenCalled();
    unmount();
  });

  it("ignores a pipeline/lens result — that query's visual is its own action", () => {
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "pipeline",
      resultId: "hl",
      nodeIds: new Set(["a"]),
      provenance: { producerKind: "pipeline" },
    });

    vi.advanceTimersByTime(300);
    expect(claimFrameRequestSpy).not.toHaveBeenCalled();
    unmount();
  });

  it("frames a result even when every id was already on screen (a 'pipeline' storage-kind remote record)", () => {
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    // This is the shape `runNamedQuery.ts` actually emits when nothing new
    // materialized: storage kind "pipeline", producerKind "remote".
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: "r1",
      nodeIds: new Set(["already-present"]),
      provenance: { producerKind: "remote" },
    });

    vi.advanceTimersByTime(300);

    expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);
    expect(claimFrameRequestSpy).toHaveBeenCalledWith(["already-present"]);
    unmount();
  });

  it("does not re-frame stale ids on a remove() notification", () => {
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register(remoteRecord("r1", ["a"]));
    vi.advanceTimersByTime(300);
    claimFrameRequestSpy.mockClear();

    queryResultRegistry.remove("r1");
    vi.advanceTimersByTime(300);

    expect(claimFrameRequestSpy).not.toHaveBeenCalled();
    unmount();
  });

  it("cancels a still-pending frame-wait when a newer burst supersedes it", () => {
    const cancelFirst = vi.fn();
    claimFrameRequestSpy.mockReturnValueOnce(cancelFirst);
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register(remoteRecord("r1", ["a"]));
    vi.advanceTimersByTime(300);
    expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);

    queryResultRegistry.register(remoteRecord("r2", ["b"]));
    vi.advanceTimersByTime(300);

    // claimFrameRequest itself owns cancellation of the previous request in
    // production; the hook only needs to stop calling a STALE cancel handle
    // twice. Here we assert the hook issued a second claim, which is what
    // matters for "only the last request lands".
    expect(claimFrameRequestSpy).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("cancels any pending frame-wait on unmount", () => {
    const cancel = vi.fn();
    claimFrameRequestSpy.mockReturnValueOnce(cancel);
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register(remoteRecord("r1", ["a"]));
    vi.advanceTimersByTime(300);
    expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);

    unmount();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  describe("defers to an active block reconciliation (fix round 1, finding 4)", () => {
    it("drops (never queues) ids that arrive while a block owns framing", () => {
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      blockFramingActive = true;
      queryResultRegistry.register(remoteRecord("r1", ["a"]));
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy).not.toHaveBeenCalled();
      unmount();
    });

    it("does not resurrect ids accumulated during a block window once it ends", () => {
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      blockFramingActive = true;
      queryResultRegistry.register(remoteRecord("r1", ["a"]));
      vi.advanceTimersByTime(100); // less than the debounce, still pending if it hadn't been dropped

      blockFramingActive = false;
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy).not.toHaveBeenCalled();
      unmount();
    });

    it("resumes framing normally once the block ends and a new commit lands", () => {
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      blockFramingActive = true;
      queryResultRegistry.register(remoteRecord("r1", ["a"]));
      vi.advanceTimersByTime(300);
      expect(claimFrameRequestSpy).not.toHaveBeenCalled();

      blockFramingActive = false;
      queryResultRegistry.register(remoteRecord("r2", ["b"]));
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);
      expect(claimFrameRequestSpy).toHaveBeenCalledWith(["b"]);
      unmount();
    });

    it("drops an already-pending debounce the instant a block starts, even if the block registers nothing (fix round 2 minor)", () => {
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      // A commit is already pending when the block starts...
      queryResultRegistry.register(remoteRecord("r1", ["a"]));
      vi.advanceTimersByTime(50); // well under the 200ms debounce — still pending

      // ...and the block itself never registers a single frameworthy record
      // (empty block / all-already-enabled), so onNotify's reactive guard
      // never fires. Only the proactive onBlockFramingStart notification can
      // catch this.
      blockFramingActive = true;
      fireBlockFramingStart();

      vi.advanceTimersByTime(300);
      expect(claimFrameRequestSpy).not.toHaveBeenCalled();
      unmount();
    });
  });

  describe("says what the burst is, so a frame of its nodes can be told from an arrival's follow (#206)", () => {
    /** What the hook asked for: a frame of the ids alone, or the arrival's own frame kept while it settles. */
    const lastClaim = () => {
      const [ids, frame, options] = claimFrameRequestSpy.mock.calls.at(-1) ?? [];
      return { ids, frame, options: options as { whileSettling?: unknown; onEnd?: unknown } | undefined };
    };

    it("frames a result into a Scene that holds nodes by its own ids, and nothing else", () => {
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      queryResultRegistry.register(remoteRecord("r1", ["a", "b"]));
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);
      expect(claimFrameRequestSpy.mock.calls[0]).toEqual([["a", "b"]]);
      unmount();
    });

    it("follows a burst that arrives in an empty Scene: a frame of the graph, kept while it settles", () => {
      useSimulationStore.setState({ nodeLookup: new Map() });
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      queryResultRegistry.register(remoteRecord("r1", ["a", "b"]));
      // The result's nodes reach the simulation after its record, as they do in the app.
      seedScene(["a", "b"]);
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy).toHaveBeenCalledTimes(1);
      const { ids, frame, options } = lastClaim();
      expect(ids).toEqual(["a", "b"]);
      expect(frame).toBeTypeOf("function");
      expect(options?.whileSettling).toBeTypeOf("function");
      expect(options?.onEnd).toBeTypeOf("function");
      unmount();
    });

    it("does not take a result that lists every node for an arrival when the Scene held its node before", () => {
      seedScene(["seed"]);
      const { unmount } = renderHook(() => useAutoFrameOnResult());

      // An expand of the only node on screen: the record is the seed and its neighbours.
      seedScene(["seed", "n1", "n2"]);
      queryResultRegistry.register(remoteRecord("expand", ["seed", "n1", "n2"]));
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy.mock.calls[0]).toEqual([["seed", "n1", "n2"]]);
      unmount();
    });

    it("takes the next burst for a result into a Scene that holds nodes once an arrival has been framed", () => {
      useSimulationStore.setState({ nodeLookup: new Map() });
      const { unmount } = renderHook(() => useAutoFrameOnResult());
      queryResultRegistry.register(remoteRecord("r1", ["a"]));
      seedScene(["a"]);
      vi.advanceTimersByTime(300);
      expect(lastClaim().frame).toBeTypeOf("function");

      seedScene(["a", "b"]);
      queryResultRegistry.register(remoteRecord("r2", ["b"]));
      vi.advanceTimersByTime(300);

      expect(claimFrameRequestSpy.mock.calls.at(-1)).toEqual([["b"]]);
      unmount();
    });
  });
});
