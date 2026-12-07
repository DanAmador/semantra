import { describe, expect, it } from "vitest";

import { evaluateTraversal } from "./evaluateTraversal";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { DEFAULT_EDGE_STYLES, EDGE_VISUAL_STATES, EdgeState } from "@/features/scene/graph/view/Graph/Edges/edgeConstants";
import { resolveEdgeState } from "@/features/scene/graph/view/Graph/Edges/utils/edgeState";

type Brain = ReturnType<typeof createGraphologyBrain>;

const chain = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  for (const [s, t] of [["a", "b"], ["b", "c"], ["c", "x"]] as const) {
    brain.mutate.addEdge(`${s}-${t}`, s, t, { id: `${s}-${t}`, source: s, target: t, type: "contact", active: true });
  }
  return brain;
};

const pathQuery = (action: "highlight" | "hide" | "dim" = "highlight", enabled = true): NamedQuery =>
  ({
    id: "path:1",
    handle: "path_1",
    label: "Path",
    origin: "user",
    action,
    target: "both",
    enabled,
    producer: { kind: "pipeline", source: pathThrough([["a"], ["c"]]), effectors: [] },
  }) as NamedQuery;

describe("a path Query's look (#152)", () => {
  it("marks its route's edges as a path when it highlights", () => {
    const result = evaluateTraversal(chain(), [pathQuery()]);
    expect([...result.pathEdgeKeys].sort()).toEqual(["a-b", "b-c"]);
    // Its nodes are highlighted as any highlight's are.
    expect([...result.highlightedNodeIds].sort()).toEqual(["a", "b", "c"]);
  });

  it("marks nothing when it hides or dims, or is off", () => {
    expect(evaluateTraversal(chain(), [pathQuery("hide")]).pathEdgeKeys.size).toBe(0);
    expect(evaluateTraversal(chain(), [pathQuery("dim")]).pathEdgeKeys.size).toBe(0);
    expect(evaluateTraversal(chain(), [pathQuery("highlight", false)]).pathEdgeKeys.size).toBe(0);
  });

  it("draws a path edge in the path state, over a dimmed Scene and a highlight", () => {
    const brain = chain();
    const link = (key: string) => ({ id: key, source: key.split("-")[0]!, target: key.split("-")[1]! });
    brain.updateEdgeAttributes("a-b", { isPath: true, isHighlighted: true });
    brain.updateNodeAttributes("a", { isDimmed: true });
    expect(resolveEdgeState(link("a-b") as never, brain)).toBe(EdgeState.PATH);
    // Hover and selection still paint over it; hidden still hides it.
    brain.updateEdgeAttributes("a-b", { isHovered: true });
    expect(resolveEdgeState(link("a-b") as never, brain)).toBe(EdgeState.HOVERED);
    brain.updateEdgeAttributes("a-b", { isHovered: false, active: false });
    expect(resolveEdgeState(link("a-b") as never, brain)).toBe(EdgeState.HIDDEN);
  });

  it("is the widest, fully opaque, steady mark in the signal colour", () => {
    expect(EDGE_VISUAL_STATES).toContain(EdgeState.PATH);
    const path = DEFAULT_EDGE_STYLES.path;
    expect(path.color).toBe(DEFAULT_EDGE_STYLES.active.color);
    expect(path.opacity).toBe(1);
    expect(path.pulse).toBe(false);
    for (const state of EDGE_VISUAL_STATES) expect(path.width).toBeGreaterThanOrEqual(DEFAULT_EDGE_STYLES[state].width);
  });
});
