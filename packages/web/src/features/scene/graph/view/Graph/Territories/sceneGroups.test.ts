import { describe, expect, it, vi } from "vitest";

import { getSceneGroups } from "./sceneGroups";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { createGroupingAlgorithmResults } from "@/features/scene/derivation/groupings/groupingAlgorithmResults";
import {
  groupingAlgorithmTasks,
  type AlgorithmTaskInput,
} from "@/features/scene/derivation/groupings/groupingAlgorithmTasks";
import type { TaskRunner } from "@/shared/lib/offThread";

/** The grouping Worker, held: each call answers only when the test says. */
const heldResults = () => {
  const calls: Array<{ input: AlgorithmTaskInput; answer: () => void }> = [];
  const runner: TaskRunner<typeof groupingAlgorithmTasks> = {
    offloads: () => true,
    stop: () => undefined,
    run: (task, input) =>
      new Promise((resolve) => {
        calls.push({ input, answer: () => resolve(groupingAlgorithmTasks[task](input) as never) });
      }),
  };
  const answerAll = async () => {
    for (const call of calls.splice(0)) call.answer();
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  };
  return { results: createGroupingAlgorithmResults(runner), calls, answerAll };
};

type Brain = ReturnType<typeof createGraphologyBrain>;

const addNode = (brain: Brain, id: string, properties?: Record<string, unknown>) =>
  brain.mutate.addNode(id, { id, label: id, type: "Thing", active: true, properties });

const addEdge = (brain: Brain, source: string, target: string) =>
  brain.mutate.addEdge(`${source}->${target}`, source, target, {
    id: `${source}->${target}`,
    source,
    target,
    type: "links",
    active: true,
  });

const twoCliques = (brain: Brain) => {
  for (const id of ["a0", "a1", "a2", "b0", "b1", "b2"]) addNode(brain, id);
  for (const [s, t] of [["a0", "a1"], ["a1", "a2"], ["a2", "a0"], ["b0", "b1"], ["b1", "b2"], ["b2", "b0"], ["a0", "b0"]]) {
    addEdge(brain, s!, t!);
  }
};

describe("getSceneGroups: the one group numbering, memoised on topology", () => {
  it("returns the same grouping until the topology changes", () => {
    const brain = createGraphologyBrain();
    twoCliques(brain);
    const first = getSceneGroups(brain);
    expect(getSceneGroups(brain)).toBe(first);
    addNode(brain, "c0");
    expect(getSceneGroups(brain)).not.toBe(first);
  });

  // #185: the numbering ran Louvain on the main thread (`brain.getCommunities()`); it reads the
  // grouping Worker's result now, the one a `group by louvain` line reads (#126).
  it("never runs Louvain on the main thread: it is pending until the grouping Worker's result lands", async () => {
    const brain = createGraphologyBrain();
    twoCliques(brain);
    const spy = vi.spyOn(brain, "getCommunities");
    const held = heldResults();

    const before = getSceneGroups(brain, held);
    expect(before.pending).toBe(true);
    expect(before.groups).toEqual([]);
    expect(held.calls.map((call) => call.input.algorithm)).toEqual(["louvain"]);
    expect(getSceneGroups(brain, held)).toBe(before);

    await held.answerAll();
    const after = getSceneGroups(brain, held);
    expect(after.pending).toBe(false);
    expect(after.groups.map((group) => group.name)).toEqual(["Group 1", "Group 2"]);
    expect(after.numberedCount).toBe(2);
    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps the landed result when a topology bump added and removed nothing (a label enriched)", async () => {
    const brain = createGraphologyBrain();
    twoCliques(brain);
    const held = heldResults();
    getSceneGroups(brain, held);
    await held.answerAll();
    const before = getSceneGroups(brain, held);

    brain.mutate.updateNode("a0", { label: "A zero" });
    const after = getSceneGroups(brain, held);
    expect(after.pending).toBe(false);
    expect(held.calls).toEqual([]);
    expect(after.groups.map((g) => g.memberIds)).toEqual(before.groups.map((g) => g.memberIds));
  });

  it("keeps the last result standing in once nodes or edges come or go, until the new one lands", async () => {
    const brain = createGraphologyBrain();
    twoCliques(brain);
    const held = heldResults();
    getSceneGroups(brain, held);
    await held.answerAll();
    addNode(brain, "c0");
    addEdge(brain, "c0", "a1");
    const standIn = getSceneGroups(brain, held);
    expect(standIn.pending).toBe(true);
    expect(standIn.groups).toHaveLength(2);
    expect(standIn.groupIndexByNode.has("c0")).toBe(false);
  });

  it("asks for nothing when every Dataset carries its own community", () => {
    const brain = createGraphologyBrain();
    for (const id of ["x0", "x1"]) addNode(brain, id, { community: 1 });
    const held = heldResults();
    expect(getSceneGroups(brain, held).pending).toBe(false);
    expect(held.calls).toEqual([]);
  });

  it("numbers unnamed groups by size, 1 the largest, and counts them", () => {
    const brain = createGraphologyBrain();
    for (const id of ["x0", "x1", "x2"]) addNode(brain, id, { community: 5 });
    for (const id of ["y0", "y1"]) addNode(brain, id, { community: 9 });
    addNode(brain, "z0", { community: 2, community_name: "Named" });
    const groups = getSceneGroups(brain);
    const byNode = (id: string) => groups.groups[groups.groupIndexByNode.get(id)!]!;
    expect(byNode("x0")).toMatchObject({ name: "Group 1", ordinal: 1 });
    expect(byNode("y0")).toMatchObject({ name: "Group 2", ordinal: 2 });
    expect(byNode("z0")).toMatchObject({ name: "Named", ordinal: null });
    expect(groups.numberedCount).toBe(2);
  });
});
