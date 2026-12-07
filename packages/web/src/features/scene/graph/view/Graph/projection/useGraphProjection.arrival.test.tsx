// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { __setArrivalSpringsForTest } from "./arrivalSprings";
import { REMOVAL_FADE_MS, __setRemovalFadesForTest } from "./removalFades";
import { useGraphProjection } from "./useGraphProjection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __setArrivalSpringsForTest(null);
  __setRemovalFadesForTest(null);
});

const nextFrame = async () => {
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
};

type Brain = ReturnType<typeof createGraphologyBrain>;

const addSpoke = (brain: Brain, index: number, from = "hub") => {
  brain.mutate.addNode(`p${index}`, { id: `p${index}`, label: `p${index}`, type: "Part", active: true });
  brain.mutate.addEdge(`e${index}`, from, `p${index}`, {
    id: `e${index}`,
    source: from,
    target: `p${index}`,
    type: "contains",
    active: true,
  });
};

const star = (spokes: number) => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("hub", { id: "hub", label: "hub", type: "Part group", active: true });
  for (let index = 0; index < spokes; index += 1) addSpoke(brain, index);
  return brain;
};

/** The real projection over `brain`, with arrivals and removal fades on, on a hand-moved clock. */
const mount = async (brain: Brain) => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  let time = 1_000;
  __setArrivalSpringsForTest({ enabled: true, now: () => time });
  __setRemovalFadesForTest({ enabled: true, now: () => time });
  useGraphStore.setState({ brain });
  const hook = renderHook(() => useGraphProjection());
  await nextFrame();
  return {
    arrivals: () => hook.result.current.arrivals,
    advance: (ms: number) => {
      time += ms;
      hook.result.current.removalFades.tick();
      hook.result.current.arrivals.tick();
    },
  };
};

describe("useGraphProjection arrivals", () => {
  it("the first read brings every node in, each gliding out of a neighbour that came before it", async () => {
    const { arrivals } = await mount(star(2));
    expect(arrivals().isArriving("hub")).toBe(true);
    expect(arrivals().anchorOf("hub")).toBeNull();
    expect(arrivals().anchorOf("p0")).toBe("hub");
    expect(arrivals().anchorOf("p1")).toBe("hub");
  });

  it("a node joining later glides out of its neighbour already on screen", async () => {
    const brain = star(1);
    const { arrivals, advance } = await mount(brain);
    advance(5_000);
    expect(arrivals().hasArrivals()).toBe(false);

    act(() => addSpoke(brain, 7, "p0"));
    await nextFrame();
    expect(arrivals().isArriving("p7")).toBe(true);
    expect(arrivals().anchorOf("p7")).toBe("p0");
    expect(arrivals().isArriving("hub")).toBe(false);
  });

  it("a node shown again by a query arrives too", async () => {
    const brain = star(2);
    const { arrivals, advance } = await mount(brain);
    advance(5_000);
    await act(async () => {
      brain.mutate.updateNodeAttribute("p1", "active", false);
    });
    await nextFrame();
    advance(5_000);

    await act(async () => {
      brain.mutate.updateNodeAttribute("p1", "active", true);
    });
    await nextFrame();
    expect(arrivals().isArriving("p1")).toBe(true);
    expect(arrivals().anchorOf("p1")).toBe("hub");
  });

  /** A Timeline step's hide Query: the derivation writes `active` to many nodes in one bulk pass. */
  const setActive = async (brain: Brain, ids: readonly string[], active: boolean) => {
    await act(async () => {
      brain.mutate.updateEachNode(
        (id, attributes) => (ids.includes(id) ? { ...attributes, active } : attributes),
        { attributes: ["active"] },
      );
    });
    await nextFrame();
  };

  it("nodes a Timeline step shows again (one bulk write) arrive, gliding out of a shown neighbour", async () => {
    const brain = star(3);
    const { arrivals, advance } = await mount(brain);
    advance(5_000);
    await setActive(brain, ["p1", "p2"], false);
    advance(5_000);
    expect(arrivals().hasArrivals()).toBe(false);

    await setActive(brain, ["p1", "p2"], true);
    expect(arrivals().isArriving("p1")).toBe(true);
    expect(arrivals().isArriving("p2")).toBe(true);
    expect(arrivals().anchorOf("p1")).toBe("hub");
    expect(arrivals().isArriving("p0")).toBe(false);
  });

  it("a hidden neighbour is never an anchor", async () => {
    const brain = star(1);
    act(() => addSpoke(brain, 5, "p0"));
    const { arrivals, advance } = await mount(brain);
    advance(5_000);
    await setActive(brain, ["hub", "p0", "p5"], false);
    advance(5_000);

    await setActive(brain, ["p5"], true);
    expect(arrivals().isArriving("p5")).toBe(true);
    expect(arrivals().anchorOf("p5")).toBeNull();
  });

  it("a bulk write that hides nodes starts no arrival", async () => {
    const brain = star(2);
    const { arrivals, advance } = await mount(brain);
    advance(5_000);
    await setActive(brain, ["p1"], false);
    expect(arrivals().hasArrivals()).toBe(false);
  });

  it("a node back while its removal ghost fades shows at once, no arrival", async () => {
    const brain = star(2);
    const { arrivals, advance } = await mount(brain);
    advance(5_000);
    await act(async () => {
      brain.mutate.updateNodeAttribute("p1", "active", false);
    });
    await nextFrame();
    advance(REMOVAL_FADE_MS / 2);

    await act(async () => {
      brain.mutate.updateNodeAttribute("p1", "active", true);
    });
    await nextFrame();
    expect(arrivals().isArriving("p1")).toBe(false);
  });

  it("a node that leaves while arriving stops arriving", async () => {
    const brain = star(2);
    const { arrivals } = await mount(brain);
    await act(async () => {
      brain.mutate.dropNode("p0");
      await Promise.resolve();
    });
    expect(arrivals().isArriving("p0")).toBe(false);
    expect(arrivals().isArriving("p1")).toBe(true);
  });

  it("a cleared Scene ends every arrival", async () => {
    const brain = star(2);
    const { arrivals } = await mount(brain);
    act(() => brain.mutate.clear());
    expect(arrivals().hasArrivals()).toBe(false);
  });
});
