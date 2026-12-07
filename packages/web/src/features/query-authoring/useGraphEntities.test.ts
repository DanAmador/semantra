// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGraphEntities } from "./useGraphEntities";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

// A burst of structural graph events must collapse into ONE trailing rebuild;
// attribute-only updates (hover/selection) must cause zero rebuilds.
describe("useGraphEntities", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Force the setTimeout(0) fallback so timing is deterministic in the
    // node/jsdom test env (mirrors useCoalescedCallback.test.ts).
    vi.stubGlobal("requestAnimationFrame", undefined);
    vi.stubGlobal("cancelAnimationFrame", undefined);

    useGraphStore.setState({ brain: createGraphologyBrain() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // renderHook doesn't expose a render-count in this testing-library version,
  // so track it ourselves via a render-counting wrapper around the hook.
  const renderCountingHook = () => {
    let renderCount = 0;
    const { result } = renderHook(() => {
      renderCount += 1;
      return useGraphEntities();
    });
    return { result, getRenderCount: () => renderCount };
  };

  it("coalesces a burst of nodeAdded events into exactly one rebuild and contains all nodes", () => {
    const { result, getRenderCount } = renderCountingHook();

    expect(result.current).toHaveLength(0);
    const renderCountBefore = getRenderCount();

    act(() => {
      const brain = useGraphStore.getState().brain;
      for (let i = 0; i < 50; i += 1) {
        const id = `n${i}`;
        brain.mutate.addNode(id, {
          id,
          label: id.toUpperCase(),
          type: "Entity",
          active: true,
        });
      }
    });

    // Before the coalesced frame fires, no rebuild has happened yet.
    expect(result.current).toHaveLength(0);

    act(() => {
      vi.runAllTimers();
    });

    expect(result.current).toHaveLength(50);
    const ids = result.current.map((e) => e.id).sort();
    expect(ids).toEqual(Array.from({ length: 50 }, (_, i) => `n${i}`).sort());

    // Only one additional render was produced by the coalesced revision bump —
    // the whole 50-event burst rebuilt exactly once.
    expect(getRenderCount()).toBe(renderCountBefore + 1);
  });

  it("does not rebuild on attribute-only updates (hover/selection)", () => {
    const brain = useGraphStore.getState().brain;
    act(() => {
      brain.mutate.addNode("n1", {
        id: "n1",
        label: "N1",
        type: "Entity",
        active: true,
      });
    });
    act(() => {
      vi.runAllTimers();
    });

    const { result, getRenderCount } = renderCountingHook();
    expect(result.current).toHaveLength(1);
    const renderCountBefore = getRenderCount();

    act(() => {
      brain.mutate.updateNode("n1", { active: false });
    });
    act(() => {
      vi.runAllTimers();
    });

    expect(result.current).toHaveLength(1);
    expect(getRenderCount()).toBe(renderCountBefore);
  });
});
