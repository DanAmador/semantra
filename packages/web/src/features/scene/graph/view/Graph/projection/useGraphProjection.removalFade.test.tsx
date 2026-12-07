// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { REMOVAL_FADE_MS, REMOVAL_LINK_FADE_MS, __setRemovalFadesForTest } from "./removalFades";
import { useGraphProjection } from "./useGraphProjection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __setRemovalFadesForTest(null);
});

const nextFrame = async () => {
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
};

const addSpoke = (brain: ReturnType<typeof createGraphologyBrain>, index: number) => {
  brain.mutate.addNode(`p${index}`, { id: `p${index}`, label: `p${index}`, type: "Part", active: true });
  brain.mutate.addEdge(`e${index}`, "hub", `p${index}`, {
    id: `e${index}`,
    source: "hub",
    target: `p${index}`,
    type: "contains",
    active: true,
  });
};

/** A star of `spokes` parts around one housing. */
const star = (spokes: number) => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("hub", { id: "hub", label: "hub", type: "Part group", active: true });
  for (let index = 0; index < spokes; index += 1) addSpoke(brain, index);
  return brain;
};

/** The real projection over `brain`, with removal fades on (as in the app) on a hand-moved clock. */
const mountFading = async (brain: ReturnType<typeof createGraphologyBrain>, options = {}) => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  let time = 1_000;
  __setRemovalFadesForTest({ enabled: true, now: () => time, ...options });
  useGraphStore.setState({ brain });
  let renders = 0;
  const hook = renderHook(() => {
    renders += 1;
    return useGraphProjection();
  });
  await nextFrame();
  const fades = () => hook.result.current.removalFades;
  return {
    hook,
    fades,
    renders: () => renders,
    nodeIds: () => hook.result.current.projectionRef.current.nodes.map((node) => node.id),
    linkIds: () => hook.result.current.projectionRef.current.links.map((link) => link.id),
    /** Moves the clock on and runs the render's per-frame tick. */
    advance: (ms: number) => {
      time += ms;
      fades().tick();
    },
  };
};

/** A despawn: the brain drops nodes one event at a time (each taking its edges), then settles. */
const despawn = async (brain: ReturnType<typeof createGraphologyBrain>, ids: string[]) => {
  await act(async () => {
    for (const id of ids) brain.mutate.dropNode(id);
    await Promise.resolve();
  });
};

describe("useGraphProjection removal fades (#75)", () => {
  it("turns what a despawn takes out into ghosts for the fade, which then leave", async () => {
    const brain = star(3);
    const { fades, nodeIds, linkIds, advance } = await mountFading(brain);

    await despawn(brain, ["p1"]);

    // Out of the Scene at once: nothing that reads the projection sees it.
    expect(nodeIds()).toEqual(["hub", "p0", "p2"]);
    expect(linkIds()).toEqual(["e0", "e2"]);
    // Drawn as a ghost, node and link, as one batch.
    expect(fades().isFadingNode("p1")).toBe(true);
    expect(fades().isFadingLink("e1")).toBe(true);
    expect(fades().isFadingNode("p0")).toBe(false);
    expect(fades().batches).toHaveLength(1);

    advance(REMOVAL_FADE_MS - 1);
    expect(fades().isFadingNode("p1")).toBe(true);
    advance(1);
    expect(fades().isFadingNode("p1")).toBe(false);
    advance(REMOVAL_LINK_FADE_MS - REMOVAL_FADE_MS);
    expect(fades().isFadingLink("e1")).toBe(false);
    expect(fades().hasFades()).toBe(false);
  });

  it("ends a ghost at once when a query brings its node back mid-fade", async () => {
    const brain = star(3);
    const { fades, nodeIds, advance } = await mountFading(brain);
    await despawn(brain, ["p1"]);
    advance(REMOVAL_FADE_MS / 2);
    expect(fades().isFadingNode("p1")).toBe(true);

    act(() => addSpoke(brain, 1));
    await nextFrame();

    expect(nodeIds()).toContain("p1");
    expect(fades().isFadingNode("p1")).toBe(false);
  });

  // The join is an animation frame away; a render frame that ends the fade can come first.
  it("holds the ghost of a node the brain adds again until the projection takes it in", async () => {
    const brain = star(3);
    const { fades, nodeIds, advance } = await mountFading(brain);
    await despawn(brain, ["p1"]);
    advance(REMOVAL_FADE_MS - 1);

    act(() => addSpoke(brain, 1));
    // The fade's last frame, before the join: the render still keeps the ghost's slot.
    advance(1);
    expect(nodeIds()).not.toContain("p1");
    expect(fades().isFadingNode("p1")).toBe(true);
    expect(fades().isFadingNode("p0")).toBe(false);

    await nextFrame();
    expect(nodeIds()).toContain("p1");
    expect(fades().isFadingNode("p1")).toBe(false);
  });

  it("fades a node whose own active flag goes off, and ends the fade when it comes back on", async () => {
    const brain = star(3);
    const { fades, nodeIds } = await mountFading(brain);

    act(() => brain.mutate.updateNodeAttribute("p1", "active", false));
    await nextFrame();
    expect(nodeIds()).not.toContain("p1");
    expect(fades().isFadingNode("p1")).toBe(true);
    expect(fades().isFadingLink("e1")).toBe(true);

    act(() => brain.mutate.updateNodeAttribute("p1", "active", true));
    await nextFrame();
    expect(nodeIds()).toContain("p1");
    expect(fades().isFadingNode("p1")).toBe(false);
  });

  it("keeps a mass despawn one pass: one batch, one commit", async () => {
    const brain = star(1_000);
    const { fades, nodeIds, renders } = await mountFading(brain);
    const before = renders();

    await despawn(
      brain,
      Array.from({ length: 1_000 }, (_, index) => `p${index}`)
    );

    expect(nodeIds()).toEqual(["hub"]);
    expect(fades().batches).toHaveLength(1);
    expect(fades().batches[0].nodeIds).toHaveLength(1_000);
    expect(fades().batches[0].links).toHaveLength(1_000);
    expect(renders() - before).toBeLessThanOrEqual(1);
  });

  it("lets a despawn past the cap leave at once, still in one pass", async () => {
    const brain = star(150);
    const { fades, nodeIds, linkIds, renders } = await mountFading(brain, { maxNodes: 100 });
    const before = renders();

    await despawn(
      brain,
      Array.from({ length: 150 }, (_, index) => `p${index}`)
    );

    expect(nodeIds()).toEqual(["hub"]);
    expect(linkIds()).toHaveLength(0);
    expect(fades().hasFades()).toBe(false);
    expect(renders() - before).toBeLessThanOrEqual(1);
  });

  it("fades nothing under reduced motion, read once and followed as it changes", async () => {
    // The viewer's preference, as `matchMedia` reports it and announces its changes.
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const query = {
      matches: true,
      addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    };
    vi.stubGlobal("matchMedia", vi.fn(() => query));
    const setReduced = (matches: boolean) => {
      query.matches = matches;
      for (const listener of listeners) listener({ matches } as MediaQueryListEvent);
    };
    try {
      const brain = star(3);
      const { fades, nodeIds } = await mountFading(brain);

      await despawn(brain, ["p1"]);
      expect(nodeIds()).toEqual(["hub", "p0", "p2"]);
      expect(fades().hasFades()).toBe(false);

      // Switched off: removals fade again.
      setReduced(false);
      await despawn(brain, ["p2"]);
      expect(fades().isFadingNode("p2")).toBe(true);

      // Switched on mid-fade: the ghost ends on the next frame.
      setReduced(true);
      fades().tick();
      expect(fades().hasFades()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fades nothing when the whole Scene is cleared", async () => {
    const brain = star(3);
    const { fades, nodeIds } = await mountFading(brain);
    await despawn(brain, ["p1"]);
    expect(fades().hasFades()).toBe(true);

    act(() => brain.mutate.clear());

    expect(nodeIds()).toEqual([]);
    expect(fades().hasFades()).toBe(false);
  });

  it("stays off in tests that do not opt in", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const brain = star(3);
    useGraphStore.setState({ brain });
    const { result } = renderHook(() => useGraphProjection());
    await nextFrame();

    await despawn(brain, ["p1"]);

    expect(result.current.removalFades.isOn()).toBe(false);
    expect(result.current.removalFades.hasFades()).toBe(false);
  });
});
