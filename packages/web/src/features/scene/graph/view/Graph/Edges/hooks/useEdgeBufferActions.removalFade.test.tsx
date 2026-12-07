// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EdgeState, edgeStateToShaderIndex } from "../edgeConstants";
import { clearEdgeGroups, publishEdgeGroups } from "../edgeGroups";
import { foldLinkWidthFactor } from "../foldLinkLook";

import { useEdgeBufferActions } from "./useEdgeBufferActions";
import { useEdgeBuffers } from "./useEdgeBuffers";

import { createGraphologyBrain, type BrainLinkAttributes, type BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphRenderRuntimeProvider, type GraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphVisualRuntimeProvider } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import { FOLDED_SLOT } from "@/features/scene/graph/style/sceneLook";
import { AttributeAccumulator } from "@/features/scene/graph/view/Graph/Coordinator/AttributeAccumulator";
import { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import {
  REMOVAL_FADE_MS,
  REMOVAL_LINK_FADE_MS,
  RemovalFades,
} from "@/features/scene/graph/view/Graph/projection/removalFades";
import type { GraphProjection } from "@/shared/types/graphData";

afterEach(() => {
  cleanup();
  clearEdgeGroups();
});

const link = (id: string, source: string, target: string) =>
  ({ id, source, target, type: "contains", active: true }) as BrainLinkAttributes;

/**
 * The edge buffers and their rebuild, as `BatchedEdges` wires them, over a hand-set projection,
 * pool and removal fades: hub and p0 are in the Scene, p1 left and fades as a ghost.
 */
const mountEdges = (capacity = 16) => {
  useGraphStore.setState({ brain: createGraphologyBrain() });
  let time = 0;
  const fades = new RemovalFades({ enabled: true, now: () => time });
  const pool = new NodeGpuPool(16);
  pool.reconcile(["hub", "p0", "p1"]);
  const projectionRef = {
    current: {
      nodes: [{ id: "hub" }, { id: "p0" }] as BrainNodeAttributes[],
      links: [link("e0", "hub", "p0")],
      structureVersion: 1,
      topologyVersion: 1,
    } as GraphProjection<BrainNodeAttributes, BrainLinkAttributes>,
  };
  // The projection's removal pass took p1 and its link out; the render kept p1's slot as a ghost.
  fades.begin(new Set(["p1"]), [link("e1", "hub", "p1")]);
  pool.retire("p1");
  const onOverflow = vi.fn();

  const wrapper = ({ children }: { children: ReactNode }) => (
    <GraphProjectionRuntimeProvider
      value={{
        projectionRef,
        nodeLookupRef: { current: new Map() },
        renderedEdgeTopologyVersionRef: { current: 1 },
        simulationTopologyVersionRef: { current: 1 },
        removalFades: fades,
      }}
    >
      <GraphRenderRuntimeProvider value={{ nodeGpuPoolRef: { current: pool } } as unknown as GraphRenderRuntime}>
        <GraphVisualRuntimeProvider
          value={{
            nodeObjectsRef: { current: new Map() },
            nodeScalesRef: { current: new Map() },
            accumulatorRef: { current: new AttributeAccumulator({ lerpDurationMs: 200 }) },
          }}
        >
          {children}
        </GraphVisualRuntimeProvider>
      </GraphRenderRuntimeProvider>
    </GraphProjectionRuntimeProvider>
  );
  const { result } = renderHook(
    () => {
      const bufferApi = useEdgeBuffers(capacity, onOverflow);
      return { bufferApi, ...useEdgeBufferActions({ bufferApi }) };
    },
    { wrapper }
  );

  const styleOf = (edgeId: string) => {
    const index = result.current.bufferApi.manager.getIndex(edgeId);
    if (index === undefined) return null;
    const { states, prevStates, transitionStarts, startIndices, endIndices } = result.current.bufferApi.buffers;
    // One value per edge: the edge's own slot.
    const vertex = index;
    return {
      state: states[vertex],
      prevState: prevStates[vertex],
      transitionStart: transitionStarts[vertex],
      ends: [startIndices[vertex], endIndices[vertex]],
    };
  };

  return {
    result,
    fades,
    pool,
    projectionRef,
    onOverflow,
    styleOf,
    advance: (ms: number) => {
      time += ms;
      fades.tick();
    },
  };
};

describe("edge rebuild with removal fades (#75)", () => {
  it("draws a removed link as a ghost that cross-fades into hidden from when it left", () => {
    const { result, pool, styleOf, advance } = mountEdges();
    advance(100);
    result.current.bufferApi.material.uniforms.animTime.value = 50;

    result.current.rebuildEdges();

    expect(styleOf("e0")?.state).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
    const ghost = styleOf("e1");
    expect(ghost).not.toBeNull();
    expect(ghost!.state).toBe(edgeStateToShaderIndex(EdgeState.HIDDEN));
    expect(ghost!.prevState).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
    expect(ghost!.transitionStart).toBeCloseTo(49.9);
    // Its ends are drawn where they are: the hub's slot and p1's ghost slot.
    expect(ghost!.ends).toEqual([pool.getSlot("hub"), pool.getGhostSlot("p1")]);
  });

  it("drops a ghost link once its fading end is let go", () => {
    const { result, fades, pool, styleOf, advance } = mountEdges();
    advance(REMOVAL_FADE_MS);
    pool.reconcile(["hub", "p0"], fades.isFadingNode);

    result.current.rebuildEdges();

    // The link's own fade runs on, but with an end gone there is nothing to draw it to.
    expect(fades.isFadingLink("e1")).toBe(true);
    expect(pool.getDrawnSlot("p1")).toBeUndefined();
    expect(styleOf("e1")).toBeNull();
  });

  it("draws the live link, not the ghost, when the link is back in the Scene", () => {
    const { result, pool, projectionRef, styleOf } = mountEdges();
    pool.allocate("p1");
    projectionRef.current.links.push(link("e1", "hub", "p1"));

    result.current.rebuildEdges();

    expect(styleOf("e1")?.state).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
  });

  it("restyles a link that comes back while its ghost is drawn, instead of letting it fade", () => {
    const { result, pool, styleOf } = mountEdges();
    result.current.rebuildEdges();
    expect(styleOf("e1")?.state).toBe(edgeStateToShaderIndex(EdgeState.HIDDEN));

    // The brain adds it again (its node came back) before the next rebuild.
    pool.allocate("p1");
    result.current.upsertEdge(link("e1", "hub", "p1"));

    const back = styleOf("e1");
    expect(back?.state).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
    expect(back?.prevState).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
  });

  it("never grows the buffer for a ghost, and gives a ghost's slot to a live link that needs it", () => {
    const { result, pool, onOverflow, styleOf } = mountEdges(2);
    result.current.rebuildEdges();
    expect(styleOf("e1")).not.toBeNull();
    expect(result.current.bufferApi.manager.getActiveEdgeCount()).toBe(2);

    // A new link arrives with the buffer full of the Scene's link and the ghost.
    pool.allocate("p2");
    result.current.upsertEdge(link("e2", "hub", "p2"));

    expect(styleOf("e2")).not.toBeNull();
    expect(styleOf("e1")).toBeNull();
    expect(onOverflow).not.toHaveBeenCalled();
  });

  it("skips ghosts that would not fit rather than growing the buffer", () => {
    const { result, onOverflow, styleOf } = mountEdges(1);
    result.current.rebuildEdges();
    expect(styleOf("e0")).not.toBeNull();
    expect(styleOf("e1")).toBeNull();
    expect(onOverflow).not.toHaveBeenCalled();
  });
});

// A fade running out costs no rebuild: only its ghost links are let go.
describe("letting go of ghost links whose time is up (#75)", () => {
  const hiddenAt = (buffers: { states: ArrayLike<number>; prevStates: ArrayLike<number> }, index: number) => {
    // One value per edge: the edge's own slot.
    const vertex = index;
    return [buffers.states[vertex], buffers.prevStates[vertex]];
  };
  const HIDDEN = edgeStateToShaderIndex(EdgeState.HIDDEN);

  it("releases and hides a ghost link once its fade is over, leaving the Scene's links as they are", () => {
    const { result, fades, styleOf, advance } = mountEdges();
    result.current.rebuildEdges();
    const { manager, buffers } = result.current.bufferApi;
    const clear = vi.spyOn(manager, "clear");
    const live = manager.getIndex("e0");
    const ghost = manager.getIndex("e1")!;

    advance(REMOVAL_LINK_FADE_MS);
    expect(fades.isFadingLink("e1")).toBe(false);
    result.current.releaseFadedLinks();

    expect(styleOf("e1")).toBeNull();
    expect(hiddenAt(buffers, ghost)).toEqual([HIDDEN, HIDDEN]);
    expect(manager.getIndex("e0")).toBe(live);
    expect(styleOf("e0")?.state).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
    expect(manager.getActiveEdgeCount()).toBe(1);
    expect(clear).not.toHaveBeenCalled();
  });

  it("releases a ghost link when an end's ghost slot is let go, though its own fade runs on", () => {
    const { result, fades, pool, styleOf, advance } = mountEdges();
    result.current.rebuildEdges();
    advance(REMOVAL_FADE_MS);
    pool.reconcile(["hub", "p0"], fades.isFadingNode);
    expect(fades.isFadingLink("e1")).toBe(true);

    result.current.releaseFadedLinks();

    expect(styleOf("e1")).toBeNull();
    expect(styleOf("e0")).not.toBeNull();
  });

  it("keeps a ghost link that still fades between ends that still draw", () => {
    const { result, styleOf, advance } = mountEdges();
    result.current.rebuildEdges();
    advance(REMOVAL_FADE_MS / 2);

    result.current.releaseFadedLinks();

    expect(styleOf("e1")?.state).toBe(HIDDEN);
    expect(styleOf("e1")?.prevState).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
  });

  it("leaves a link alone that came back and took its ghost's slot over", () => {
    const { result, pool, styleOf, advance } = mountEdges();
    result.current.rebuildEdges();
    pool.allocate("p1");
    result.current.upsertEdge(link("e1", "hub", "p1"));
    advance(REMOVAL_LINK_FADE_MS);

    result.current.releaseFadedLinks();

    expect(styleOf("e1")?.state).toBe(edgeStateToShaderIndex(EdgeState.DEFAULT));
  });
});


describe("edge rebuild with Groups", () => {
  const groupsOf = (api: ReturnType<typeof mountEdges>["result"]["current"]["bufferApi"], edgeId: string) => {
    const index = api.manager.getIndex(edgeId)!;
    return [api.buffers.srcGroups[index], api.buffers.dstGroups[index], api.buffers.bundleWeights[index]];
  };

  it("writes each link's two Groups (1-based) and how many links share the pair", () => {
    const { result, projectionRef } = mountEdges();
    projectionRef.current.links.push(link("e2", "p0", "hub"));
    publishEdgeGroups(new Map([["hub", 0], ["p0", 3]]), ["#ff0000", "#00ff00", "#0000ff", "#ffffff"]);

    result.current.rebuildEdges();

    // hub -> p0 and p0 -> hub are one pair of Groups: both lanes hold two.
    expect(groupsOf(result.current.bufferApi, "e0")).toEqual([1, 4, 2]);
    expect(groupsOf(result.current.bufferApi, "e2")).toEqual([4, 1, 2]);
  });

  it("thins a link by how many links its busier end has when the Scene has no Groups", () => {
    const { result, projectionRef } = mountEdges();
    projectionRef.current.links.push(link("e2", "hub", "p0"), link("e3", "hub", "p0"));

    result.current.rebuildEdges();

    // No Group at either end; the hub is at three links' ends, so each is as crowded as the hub.
    expect(groupsOf(result.current.bufferApi, "e0")).toEqual([0, 0, 3]);
  });
});

describe("a fold link in the edge buffers (ticket semantra/supernodes/045)", () => {
  const foldLink = (count: number) =>
    ({
      id: "foldlink:hub|p0",
      source: "hub",
      target: "p0",
      type: "folded",
      fold: true,
      count,
      active: true,
    }) as unknown as BrainLinkAttributes;

  it("draws wider for the connections it stands for, in the fold links' own relation slot, and an ordinary link not at all wider", () => {
    const { result, projectionRef } = mountEdges();
    projectionRef.current.links.push(foldLink(16));

    result.current.rebuildEdges();

    const { bufferApi } = result.current;
    const { widthBoosts, relationSlots } = bufferApi.buffers;
    const plain = bufferApi.manager.getIndex("e0")!;
    const folded = bufferApi.manager.getIndex("foldlink:hub|p0")!;
    expect(widthBoosts[plain]).toBe(0);
    expect(widthBoosts[folded]).toBeCloseTo(foldLinkWidthFactor(16) - 1, 5);
    expect(relationSlots[folded]).toBe(FOLDED_SLOT);
    expect(relationSlots[plain]).toBe(0);
  });

  it("is rewritten when the count it stands for changes, and not rewritten when nothing did", () => {
    const { result, projectionRef } = mountEdges();
    projectionRef.current.links.push(foldLink(2));
    result.current.rebuildEdges();
    const { bufferApi } = result.current;
    const folded = bufferApi.manager.getIndex("foldlink:hub|p0")!;
    const before = bufferApi.buffers.widthBoosts[folded];
    const setGroups = vi.spyOn(bufferApi, "setGroups");
    const markGroups = vi.spyOn(bufferApi, "markGroupAttributes");

    // The same link again: nothing is written and nothing is marked for upload.
    result.current.upsertEdge(foldLink(2));
    expect(setGroups).not.toHaveBeenCalled();
    expect(markGroups).not.toHaveBeenCalled();
    expect(bufferApi.buffers.widthBoosts[folded]).toBe(before);

    // A different count: written once, marked once.
    result.current.upsertEdge(foldLink(40));
    expect(setGroups).toHaveBeenCalledTimes(1);
    expect(markGroups).toHaveBeenCalledTimes(1);
    expect(bufferApi.buffers.widthBoosts[folded]).toBeCloseTo(foldLinkWidthFactor(40) - 1, 5);
    expect(bufferApi.buffers.widthBoosts[folded]).toBeGreaterThan(before!);
  });
});
