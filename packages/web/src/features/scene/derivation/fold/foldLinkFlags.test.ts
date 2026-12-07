import { describe, expect, it } from "vitest";

import { foldLinkFlags } from "./foldLinkFlags";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { EdgeState } from "@/features/scene/graph/view/Graph/Edges/edgeConstants";
import { resolveEdgeState } from "@/features/scene/graph/view/Graph/Edges/utils/edgeState";

const seed = () => {
  const brain = createGraphologyBrain();
  for (const id of ["hubA", "hubB", "m1", "m2"]) brain.mutate.addNode(id, { id, label: id, active: true });
  brain.mutate.addEdge("e1", "m1", "hubB", { id: "e1", source: "m1", target: "hubB", type: "calls", active: false });
  brain.mutate.addEdge("e2", "m2", "hubB", { id: "e2", source: "m2", target: "hubB", type: "calls", active: false });
  const link = { id: "foldlink:hubA|hubB", source: "hubA", target: "hubB", type: "folded", fold: true as const, edgeKeys: ["e1", "e2"] };
  return { brain, link };
};

describe("a fold link's look comes from its hubs and its source links", () => {
  it("reads default with nothing painted", () => {
    const { brain, link } = seed();
    expect(foldLinkFlags(link, brain.graph)).toMatchObject({ isHidden: false, isHovered: false, isDimmed: false, isPath: false });
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.DEFAULT);
  });

  it("reads hovered when the pointer is on the link itself, whose id the hover store holds", () => {
    const { brain, link } = seed();
    const hovered = new Set([link.id]);
    expect(foldLinkFlags(link, brain.graph, hovered).isHovered).toBe(true);
    expect(foldLinkFlags(link, brain.graph, new Set(["foldlink:other|pair"])).isHovered).toBe(false);
    expect(foldLinkFlags(link, brain.graph).isHovered).toBe(false);
  });

  it("reads hovered when either hub is hovered", () => {
    const { brain, link } = seed();
    brain.mutate.updateNodeAttribute("hubA", "isHovered", true);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.HOVERED);
  });

  it("reads path when a source link is on a route, and hovered over it", () => {
    const { brain, link } = seed();
    brain.mutate.updateEdgeAttribute("e2", "isPath", true);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.PATH);
    brain.mutate.updateNodeAttribute("hubB", "isHovered", true);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.HOVERED);
  });

  it("reads active when both hubs are selected, dimmed when either is dimmed", () => {
    const { brain, link } = seed();
    brain.mutate.updateNodeAttribute("hubA", "isActive", true);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.DEFAULT);
    brain.mutate.updateNodeAttribute("hubB", "isActive", true);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.ACTIVE);
    brain.mutate.updateNodeAttribute("hubA", "isActive", false);
    brain.mutate.updateNodeAttribute("hubB", "isActive", false);
    brain.mutate.updateNodeAttribute("hubB", "isDimmed", true);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.DIMMED);
  });

  it("reads hidden when a hub is hidden or gone", () => {
    const { brain, link } = seed();
    brain.mutate.updateNodeAttribute("hubA", "active", false);
    expect(resolveEdgeState(link as never, brain)).toBe(EdgeState.HIDDEN);
    expect(foldLinkFlags({ ...link, source: "nowhere" }, brain.graph).isHidden).toBe(true);
  });
});
