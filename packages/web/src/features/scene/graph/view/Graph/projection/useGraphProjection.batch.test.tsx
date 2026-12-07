// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useGraphProjection } from "./useGraphProjection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const nextFrame = async () => {
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
};

/** A star of `spokes` parts around one housing, as a CAD contact graph often is. */
const star = (spokes: number) => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("hub", { id: "hub", label: "hub", type: "Part group", active: true });
  for (let index = 0; index < spokes; index += 1) {
    brain.mutate.addNode(`p${index}`, { id: `p${index}`, label: `p${index}`, type: "Part", active: true });
    brain.mutate.addEdge(`e${index}`, "hub", `p${index}`, {
      id: `e${index}`,
      source: "hub",
      target: `p${index}`,
      type: "contains",
      active: true,
    });
  }
  return brain;
};

describe("useGraphProjection on a mass hide (a big model folding its parts)", () => {
  it("applies a burst of edge updates in one pass at the next frame, not one scan per edge", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const brain = star(150);
    useGraphStore.setState({ brain });
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useGraphProjection();
    });
    await nextFrame();
    const links = () => result.current.projectionRef.current.links;
    expect(links()).toHaveLength(150);
    const before = renders;

    // As derivation hides: one bulk write for the nodes, then one write per edge.
    act(() => {
      brain.updateEachNode((id, attrs) => (id.startsWith("p") ? { ...attrs, active: false } : attrs), {
        attributes: ["active"],
      });
      for (let index = 0; index < 150; index += 1) brain.updateEdgeAttributes(`e${index}`, { active: false });
    });
    // Nothing read the whole projection per event: the links wait for the frame.
    expect(links().every((link) => link.active !== false)).toBe(true);

    await nextFrame();

    // Hidden links stay in the projection (the simulation filters them by their flag).
    expect(links()).toHaveLength(150);
    expect(links().every((link) => link.active === false)).toBe(true);
    expect(renders - before).toBeLessThanOrEqual(1);
  });

  it("still takes a node out when its own active flag is set off", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const brain = star(3);
    useGraphStore.setState({ brain });
    const { result } = renderHook(() => useGraphProjection());
    await nextFrame();

    act(() => brain.mutate.updateNodeAttribute("p1", "active", false));
    await nextFrame();

    expect(result.current.projectionRef.current.nodes.map((node) => node.id)).toEqual(["hub", "p0", "p2"]);
    expect(result.current.projectionRef.current.links.map((link) => link.id)).toEqual(["e0", "e2"]);
  });

  it("takes in a node hidden before it ever showed once a bulk write shows it (a folded part opened)", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const brain = star(3);
    // p1 is hidden before the projection first reads the brain, as a fold hides parts on import.
    brain.mutate.updateNodeAttribute("p1", "active", false);
    useGraphStore.setState({ brain });
    const { result } = renderHook(() => useGraphProjection());
    await nextFrame();
    expect(result.current.projectionRef.current.nodes.map((node) => node.id)).not.toContain("p1");

    act(() => {
      brain.updateEachNode((id, attrs) => (id === "p1" ? { ...attrs, active: true } : attrs), { attributes: ["active"] });
      brain.updateEdgeAttributes("e1", { active: true });
    });
    await nextFrame();

    expect(result.current.projectionRef.current.nodes.map((node) => node.id)).toContain("p1");
    expect(result.current.projectionRef.current.links.map((link) => link.id)).toContain("e1");
  });

  it("takes a whole Dataset out in one pass when it is despawned, before anything renders again", async () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const brain = star(300);
    useGraphStore.setState({ brain });
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useGraphProjection();
    });
    await nextFrame();
    const before = renders;

    // A despawn drops node by node (each drop takes its edges with it), one event each.
    await act(async () => {
      for (let index = 0; index < 300; index += 1) brain.mutate.dropNode(`p${index}`);
      await Promise.resolve();
    });

    // Settled before the next frame: no node the brain no longer has is left to render.
    expect(result.current.projectionRef.current.nodes.map((node) => node.id)).toEqual(["hub"]);
    expect(result.current.projectionRef.current.links).toHaveLength(0);
    expect(renders - before).toBeLessThanOrEqual(1);
  });
});
