// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { foldPlanOf } from "./foldPlanStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { GroupingAlgorithmReadyListener } from "@/features/scene/derivation/groupings/groupingAlgorithmResults";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";

/**
 * A Louvain result that lands from the grouping Worker after the fold was set (a Workspace opened
 * folded, Collapse right after choosing Communities) has to fold then, not at the next hover. The
 * results module is the real one except that its landing announcements are captured, so the test
 * can hold a result back and let it land.
 */
const listeners = new Set<GroupingAlgorithmReadyListener>();
vi.mock("@/features/scene/derivation/groupings/groupingAlgorithmResults", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/scene/derivation/groupings/groupingAlgorithmResults")>();
  return {
    ...actual,
    onGroupingAlgorithmReady: (listener: GroupingAlgorithmReadyListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

afterEach(() => {
  cleanup();
  useNamedQueryStore.getState().clear();
  listeners.clear();
});

describe("the derivation hears a grouping result land", () => {
  it("listens while mounted and stops when it unmounts", () => {
    const hook = renderHook(() => useDerivationSync());
    expect(listeners.size).toBe(1);
    hook.unmount();
    expect(listeners.size).toBe(0);
  });

  it("works the fold out again when a result lands", async () => {
    clearPipelineCache();
    const brain = createGraphologyBrain();
    // Two cliques of four joined by one link: Louvain finds the two.
    const cliques = [["a1", "a2", "a3", "a4"], ["b1", "b2", "b3", "b4"]];
    for (const id of cliques.flat()) brain.mutate.addNode(id, { id, label: id, type: "Func", active: true, sourceId: "t", properties: {} });
    let at = 0;
    for (const members of cliques) {
      for (let i = 0; i < members.length; i += 1) {
        for (let j = i + 1; j < members.length; j += 1) {
          brain.mutate.addEdge(`e${at}`, members[i]!, members[j]!, { id: `e${at}`, source: members[i]!, target: members[j]!, type: "calls", active: true, sourceId: "t" });
          at += 1;
        }
      }
    }
    brain.mutate.addEdge("bridge", "a1", "b1", { id: "bridge", source: "a1", target: "b1", type: "calls", active: true, sourceId: "t" });
    useGraphStore.setState({ brain });
    renderHook(() => useDerivationSync());
    await act(async () => {
      setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
      const id = liveGroupingLine(useNamedQueryStore.getState().queries)!.id;
      await runQueryCommand({ family: "grouping", kind: "setFold", id, fold: { layer: 1 } });
    });
    // Without a Worker the result is here at once, so the fold is already worked out; what the
    // announcement adds is a recompute, which must leave the same plan.
    const plan = foldPlanOf(brain);
    expect(plan.hubs.size).toBe(2);
    act(() => {
      for (const listener of [...listeners]) listener("louvain", true);
    });
    expect(foldPlanOf(brain)).toBe(plan);
  });
});
