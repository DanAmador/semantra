// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSalienceSync } from "./useSalienceSync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** A graph arriving one row at a time, as an ingest adds it: every edge is its own event. */
const ingestChain = (brain: ReturnType<typeof createGraphologyBrain>, count: number) => {
  for (let index = 0; index < count; index += 1) {
    brain.mutate.addNode(`n${index}`, { id: `n${index}`, label: `n${index}`, type: "Part", active: true });
    if (index > 0) {
      brain.mutate.addEdge(`e${index}`, `n${index - 1}`, `n${index}`, {
        id: `e${index}`,
        source: `n${index - 1}`,
        target: `n${index}`,
        type: "touches",
        active: true,
      });
    }
  }
};

describe("useSalienceSync on a streaming ingest", () => {
  it("ranks hubs once per frame, not once per added node or edge (a large import stays linear)", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const brain = createGraphologyBrain();
    useGraphStore.setState({ brain });
    const rank = vi.spyOn(brain, "getTopHubs");
    renderHook(() => useSalienceSync({ brain }));
    // The mount paint ranks the empty graph (below the minimum order it skips ranking).
    rank.mockClear();

    ingestChain(brain, 200);

    expect(rank).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersToNextFrame();
    });
    expect(rank).toHaveBeenCalledTimes(1);
  });
});
