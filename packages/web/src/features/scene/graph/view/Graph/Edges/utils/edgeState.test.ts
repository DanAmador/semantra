import { describe, expect, it } from "vitest";

import { EdgeState } from "../edgeConstants";

import { resolveDepartedEdgeState, resolveEdgeState } from "./edgeState";

import { createGraphologyBrain, type BrainLinkAttributes } from "@/entities/brain/model/graphologyBrain";

const seedBrain = (edgeAttrs: Record<string, unknown> = {}) => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("a", { id: "a", label: "A", type: "Node", active: true });
  brain.mutate.addNode("b", { id: "b", label: "B", type: "Node", active: true });
  brain.mutate.addEdge("e-ab", "a", "b", {
    id: "e-ab",
    source: "a",
    target: "b",
    type: "link",
    active: true,
    ...edgeAttrs,
  });
  return brain;
};

const edge = { id: "e-ab", source: "a", target: "b" };

// Projection dim/hide is painted into the endpoints' brain attrs, so resolveEdgeState reads
// those directly. These tests seed the attrs a projection would produce.
describe("resolveEdgeState", () => {
  it("dims an edge when an endpoint is dimmed (projection excludes it)", () => {
    const brain = seedBrain();
    brain.updateNodeAttributes("a", { isDimmed: true });

    expect(resolveEdgeState(edge, brain)).toBe(EdgeState.DIMMED);
  });

  it("keeps an edge default when neither endpoint is dimmed (both in focus)", () => {
    const brain = seedBrain();

    expect(resolveEdgeState(edge, brain)).toBe(EdgeState.DEFAULT);
  });

  it("keeps active edges above projection dimming", () => {
    const brain = seedBrain({ isActive: true });
    brain.updateNodeAttributes("a", { isDimmed: true });

    expect(resolveEdgeState(edge, brain)).toBe(EdgeState.ACTIVE);
  });

  it("keeps hovered edges above projection dimming", () => {
    const brain = seedBrain({ isHovered: true });
    brain.updateNodeAttributes("a", { isDimmed: true });

    expect(resolveEdgeState(edge, brain)).toBe(EdgeState.HOVERED);
  });

  it("orders a route link hidden > hovered > path > active, as the accumulator does (#231)", () => {
    expect(resolveEdgeState(edge, seedBrain({ isPath: true, isActive: true }))).toBe(EdgeState.PATH);
    expect(resolveEdgeState(edge, seedBrain({ isPath: true, isActive: true, isHovered: true }))).toBe(
      EdgeState.HOVERED
    );
    expect(resolveEdgeState(edge, seedBrain({ isPath: true, active: false }))).toBe(EdgeState.HIDDEN);
    // Off a route, selection still wins over hover.
    expect(resolveEdgeState(edge, seedBrain({ isActive: true, isHovered: true }))).toBe(EdgeState.ACTIVE);
  });
});

describe("resolveDepartedEdgeState (what a removal ghost fades from, #75)", () => {
  const departed = (flags: Partial<BrainLinkAttributes> = {}) =>
    ({ id: "e-ab", source: "a", target: "b", type: "link", ...flags }) as BrainLinkAttributes;

  it("reads the link's own last flags, not its (gone or hidden) ends", () => {
    expect(resolveDepartedEdgeState(departed())).toBe(EdgeState.DEFAULT);
    expect(resolveDepartedEdgeState(departed({ isActive: true }))).toBe(EdgeState.ACTIVE);
    expect(resolveDepartedEdgeState(departed({ isPath: true, isDimmed: true }))).toBe(EdgeState.PATH);
    expect(resolveDepartedEdgeState(departed({ isHighlighted: true }))).toBe(EdgeState.PREVIEWED);
    expect(resolveDepartedEdgeState(departed({ isDimmed: true }))).toBe(EdgeState.DIMMED);
  });

  it("leaves a link that was already hidden hidden: nothing to fade", () => {
    expect(resolveDepartedEdgeState(departed({ active: false, isActive: true }))).toBe(EdgeState.HIDDEN);
  });
});
