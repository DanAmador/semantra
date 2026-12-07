// @vitest-environment jsdom
// #126: an algorithm Grouping's result comes back from the grouping Worker after the read that
// asked for it. The derivation shows no Groups until it lands (the last graph's while a newer
// one's is on its way), then re-derives: the engine's getter, the React hook, the layout's key,
// the key menu's counts and the simulation's wake-up all pick it up.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The grouping Worker, held: each call answers only when the test says. */
const held = vi.hoisted(() => {
  const calls: Array<{ input: AlgorithmTaskInput; answer: () => void }> = [];
  return { calls };
});

vi.mock("./groupingAlgorithmRunner", async () => {
  const { groupingAlgorithmTasks } = await import("./groupingAlgorithmTasks");
  const runner: TaskRunner<typeof Tasks> = {
    offloads: () => true,
    stop: () => undefined,
    run: (task, input) =>
      new Promise((resolve) => {
        held.calls.push({ input, answer: () => resolve(groupingAlgorithmTasks[task](input) as never) });
      }),
  };
  return { groupingAlgorithmRunner: runner };
});

import { getActiveGroupings } from "./activeGroupings";
import { GROUPING_ALGORITHM_DEBOUNCE_MS, onGroupingAlgorithmReady } from "./groupingAlgorithmResults";
import type { AlgorithmTaskInput, groupingAlgorithmTasks as Tasks } from "./groupingAlgorithmTasks";
import { useActiveGroupings } from "./useActiveGroupings";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { setLiveGrouping, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { arrangeLayoutFor } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import { algorithmResultMovesLayout } from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import { outlineKeyOf } from "@/features/scene/graph/view/Graph/Territories/territoryModel";
import { groupingRegionCount } from "@/features/shell/console/groupCounts";
import type { TaskRunner } from "@/shared/lib/offThread";

// Two cliques of four joined by one link: Louvain splits them, components keeps one piece.
const ids = ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"];
const PAYLOAD = {
  nodes: ids.map((id) => ({ id, label: id, type: id.startsWith("a") ? "left" : "right", properties: {} })),
  links: [
    ...["a", "b"].flatMap((side) =>
      [
        [1, 2],
        [1, 3],
        [1, 4],
        [2, 3],
        [2, 4],
        [3, 4],
      ].map(([x, y]) => ({ id: `${side}${x}-${side}${y}`, source: `${side}${x}`, target: `${side}${y}`, type: "links" }))
    ),
    { id: "a4-b1", source: "a4", target: "b1", type: "links" },
  ],
};

const brain = () => useGraphStore.getState().brain;

/** Answers every held call, then lets the landings' callbacks run. */
const answerAll = async () => {
  for (const call of held.calls.splice(0)) call.answer();
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
};

beforeEach(async () => {
  vi.useRealTimers();
  held.calls.length = 0;
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().resetScene();
  await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("an algorithm Grouping before and after its result lands", () => {
  it("shows no Groups before the first result, then its Groups, with a new stamp and layout key", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const before = getActiveGroupings().outline!;
    expect(before.groups).toEqual([]);
    expect(before.pending).toBe("first");
    expect(held.calls.map((call) => call.input.algorithm)).toEqual(["louvain"]);
    // Asking again before it lands changes nothing and starts nothing.
    expect(getActiveGroupings().outline).toBe(before);
    expect(held.calls).toHaveLength(1);

    const heard = vi.fn();
    const off = onGroupingAlgorithmReady(heard);
    await answerAll();
    off();

    expect(heard).toHaveBeenCalledWith("louvain", true);
    const after = getActiveGroupings().outline!;
    expect(after).not.toBe(before);
    expect(after.pending).toBeUndefined();
    expect(after.groups.map((group) => group.memberCount)).toEqual([4, 4]);
    expect(after.algorithmStamp).not.toBe(before.algorithmStamp);
    // What the layout and the territories key on changes with it, though line and topology did not.
    expect(arrangeLayoutFor(after, null).key).not.toBe(arrangeLayoutFor(before, null).key);
    expect(outlineKeyOf(after)).not.toBe(outlineKeyOf(before));
  });

  it("keeps the last Groups while a changed graph is recomputed, debounced, then takes the new ones", async () => {
    vi.useFakeTimers();
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "components" }] });
    getActiveGroupings();
    await answerAll();
    const first = getActiveGroupings().outline!;
    expect(first.groups.map((group) => group.memberCount)).toEqual([8]);

    await useGraphStore.getState().ingest(
      {
        nodes: [
          { id: "c1", label: "c1", type: "left", properties: {} },
          { id: "c2", label: "c2", type: "left", properties: {} },
          { id: "c3", label: "c3", type: "left", properties: {} },
        ],
        links: [
          { id: "c1-c2", source: "c1", target: "c2", type: "links" },
          { id: "c2-c3", source: "c2", target: "c3", type: "links" },
        ],
      },
      { sourceId: "sample" }
    );
    const stale = getActiveGroupings().outline!;
    expect(stale.pending).toBe("refresh");
    expect(stale.groups.map((group) => group.memberCount)).toEqual([8]);
    expect(stale.membership.has("c1")).toBe(false);
    // Nothing is sent until the graph has been still for the debounce.
    expect(held.calls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(GROUPING_ALGORITHM_DEBOUNCE_MS);
    expect(held.calls).toHaveLength(1);
    expect(held.calls[0]!.input.order).toBe(11);
    await answerAll();

    const fresh = getActiveGroupings().outline!;
    expect(fresh.pending).toBeUndefined();
    expect(fresh.groups.map((group) => group.memberCount)).toEqual([8, 3]);
  });

  it("useActiveGroupings re-derives when the result lands, with no topology or line change", async () => {
    vi.useFakeTimers();
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const { result } = renderHook(() => useActiveGroupings());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(result.current.outline?.pending).toBe("first");
    expect(result.current.outline?.groups).toEqual([]);

    await act(async () => {
      await answerAll();
      await vi.runAllTimersAsync();
    });
    expect(result.current.outline?.pending).toBeUndefined();
    expect(result.current.outline?.groups).toHaveLength(2);
  });
});

describe("the key menu's counts (#126)", () => {
  it("counts Louvain only once something ran it, and asks for components and k-core, showing counting meanwhile", async () => {
    const louvain = { keys: [{ kind: "algorithm" as const, algorithm: "louvain" as const }] };
    const components = { keys: [{ kind: "algorithm" as const, algorithm: "components" as const }] };

    expect(groupingRegionCount(brain(), louvain)).toBe("counting");
    expect(held.calls).toHaveLength(0);

    expect(groupingRegionCount(brain(), components)).toBe("counting");
    expect(held.calls.map((call) => call.input.algorithm)).toEqual(["components"]);
    await answerAll();
    expect(groupingRegionCount(brain(), components)).toBe(1);

    // A Louvain Grouping turns on: its result counts in the menu too.
    setLiveGrouping(louvain);
    getActiveGroupings();
    await answerAll();
    expect(groupingRegionCount(brain(), louvain)).toBe(2);
  });
});

describe("a count while the graph changes (#126)", () => {
  it("keeps a switched-off Louvain line's last count after a graph change, since nothing runs Louvain for it", async () => {
    const louvain = { keys: [{ kind: "algorithm" as const, algorithm: "louvain" as const }] };
    const line = setLiveGrouping(louvain);
    getActiveGroupings();
    await answerAll();
    expect(groupingRegionCount(brain(), louvain)).toBe(2);

    useNamedQueryStore.getState().setEnabled(line.id, false);
    await useGraphStore.getState().ingest(
      { nodes: [{ id: "c1", label: "c1", type: "left", properties: {} }], links: [] },
      { sourceId: "sample" }
    );

    // Stale but present: its last count, not a wait that never ends.
    expect(groupingRegionCount(brain(), louvain)).toBe(2);
    expect(held.calls).toHaveLength(0);
  });
});

describe("waking the layout (#126)", () => {
  it("moves the layout only when the Grouping it follows uses the algorithm that landed", () => {
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    expect(algorithmResultMovesLayout("cluster", "louvain")).toBe(true);
    expect(algorithmResultMovesLayout("tree", "louvain")).toBe(true);
    expect(algorithmResultMovesLayout("cluster", "components")).toBe(false);
    expect(algorithmResultMovesLayout("radial", "louvain")).toBe(false);

    // Outline only: Cluster still packs it, Tree and Force follow Arrange alone.
    setGroupingFlag(line.id, "arrange", false);
    expect(algorithmResultMovesLayout("cluster", "louvain")).toBe(true);
    expect(algorithmResultMovesLayout("force", "louvain")).toBe(false);
  });
});
