// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { Group } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EdgeLabelInjector } from "./EdgeLabelInjector";

import { useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { pathThrough } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { EMPTY_FOLD_PLAN, foldLinkId } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";
import type { GraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useLabelStore } from "@/shared/store/labelStore";

let frame: Array<() => void> = [];
vi.mock("@react-three/fiber", () => ({
  useFrame: (cb: (state: { clock: { elapsedTime: number } }) => void) => {
    frame.push(() => cb({ clock: { elapsedTime: 100 } }));
  },
}));

// The label body (troika text) is not under test; only which labels mount and where their group sits.
const groups = new Map<string, Group>();
vi.mock("./EdgeLabel", () => ({
  EdgeLabel: ({ label, groupRef }: { label: string; groupRef?: (g: Group | null) => void }) => {
    const group = new Group();
    groups.set(label, group);
    groupRef?.(group);
    return <span data-testid="edge-label">{label}</span>;
  },
}));

const slots = new Map<string, number>();
const pool = {
  positionData: new Float32Array(16 * 4),
  getSlot: (id: string) => slots.get(id),
};
const runtime = { nodeGpuPoolRef: { current: pool } } as unknown as GraphRenderRuntime;

const brain = () => useGraphStore.getState().brain;
const ids = ["p0", "p1", "p2", "off"];

const setPath = (stops: string[][]) => {
  useNamedQueryStore.setState({
    queries: [
      {
        id: "q-path",
        handle: "route",
        enabled: true,
        producer: { kind: "pipeline", source: pathThrough(stops), effectors: [] },
      } as never,
    ],
  });
};

const clearPath = () => {
  useNamedQueryStore.setState({ queries: [] });
};

beforeEach(() => {
  frame = [];
  groups.clear();
  slots.clear();
  ids.forEach((id, i) => {
    slots.set(id, i);
    pool.positionData.set([i * 10, 0, 0, 1], i * 4);
    brain().mutate.addNode(id, { id, label: id, type: "Thing", active: true });
  });
  const link = (key: string, s: string, t: string, type: string) =>
    brain().mutate.addEdge(key, s, t, { id: key, source: s, target: t, type, active: true });
  link("a", "p0", "p1", "parent of");
  link("b", "p1", "p2", "spouse of");
  link("c", "p0", "off", "friend of");
  useLabelStore.getState().setShowEdgeLabelsOnHover(true);
});

afterEach(() => {
  cleanup();
  publishFoldPlan(brain(), EMPTY_FOLD_PLAN);
  brain().mutate.clear();
  useNamedQueryStore.setState({ queries: [] });
  useHoverStore.setState({ hoveredEdgeKeys: new Set() });
  useLabelStore.getState().setShowEdgeLabelsOnHover(false);
});

const mount = () =>
  render(
    <GraphRenderRuntimeProvider value={runtime}>
      <EdgeLabelInjector />
    </GraphRenderRuntimeProvider>,
  );

const shown = () => screen.queryAllByTestId("edge-label").map((n) => n.textContent);

describe("EdgeLabelInjector: a found path names its links (audit F19)", () => {
  it("shows no labels with no path", () => {
    mount();
    expect(shown()).toEqual([]);
  });

  it("shows one relation label per path link, and none for a link off the path", () => {
    mount();
    act(() => setPath([["p0"], ["p2"]]));
    expect(shown().sort()).toEqual(["parent of", "spouse of"]);
  });

  it("names the links of a path Query's route", () => {
    mount();
    act(() => setPath([["p0"], ["p2"]]));
    // Found from the Query's stops, not from a pass over every edge.
    expect(shown().sort()).toEqual(["parent of", "spouse of"]);
  });

  it("shows path labels by default, with the Link labels toggle off", () => {
    useLabelStore.getState().setShowEdgeLabelsOnHover(false);
    mount();
    act(() => setPath([["p0"], ["p2"]]));
    expect(shown().sort()).toEqual(["parent of", "spouse of"]);
  });

  it("keeps the hover label to the toggle: off, a hovered off-path link shows nothing", () => {
    useLabelStore.getState().setShowEdgeLabelsOnHover(false);
    mount();
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set(["c"]) }));
    expect(shown()).toEqual([]);
  });

  it("picks up a link added between path nodes after it was found, on the next frame", () => {
    mount();
    act(() => setPath([["p0"], ["p2"]]));
    expect(shown()).toHaveLength(2);
    act(() => {
      brain().mutate.addEdge("d", "p0", "p1", { id: "d", source: "p0", target: "p1", type: "cousin of", active: true });
      frame.forEach((f) => f());
    });
    expect(shown().sort()).toEqual(["parent of \u00b7 cousin of", "spouse of"]);
  });

  it("labels the links of a path whose node set is in no particular order", () => {
    mount();
    act(() => setPath([["p2"], ["p0"]]));
    expect(shown().sort()).toEqual(["parent of", "spouse of"]);
  });

  it("clears them when the path is cleared", () => {
    mount();
    act(() => setPath([["p0"], ["p1"]]));
    expect(shown()).toEqual(["parent of"]);
    act(() => clearPath());
    expect(shown()).toEqual([]);
  });

  it("follows the nodes: a label moves with its link every frame", () => {
    mount();
    act(() => setPath([["p0"], ["p1"]]));
    const group = groups.get("parent of")!;
    expect(group.position.x).toBe(5);
    pool.positionData.set([40, 0, 0, 1], 4); // p1 moves
    act(() => frame.forEach((f) => f()));
    expect(group.position.x).toBe(20);
  });

  it("gives a hovered path link one label, not two", () => {
    mount();
    act(() => setPath([["p0"], ["p1"]]));
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set(["a"]) }));
    expect(shown()).toEqual(["parent of"]);
  });

  it("still labels a hovered link that is off the path", () => {
    mount();
    act(() => setPath([["p0"], ["p1"]]));
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set(["c"]) }));
    expect(shown().sort()).toEqual(["friend of", "parent of"]);
  });

  it("keeps the hover label when there is no path", () => {
    mount();
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set(["c"]) }));
    expect(shown()).toEqual(["friend of"]);
  });
});

describe("EdgeLabelInjector: a hovered fold link (ticket semantra/supernodes/045)", () => {
  const foldedId = foldLinkId("p0", "p1");
  const publishFolded = (extra: Partial<{ count: number; forward: number; reverse: number; bidirectional: boolean }> = {}) =>
    publishFoldPlan(brain(), {
      ...EMPTY_FOLD_PLAN,
      links: [
        {
          id: foldedId,
          source: "p0",
          target: "p1",
          type: "folded",
          fold: true,
          count: 7,
          forward: 7,
          reverse: 0,
          bidirectional: false,
          weight: 7,
          types: { "parent of": 5, "spouse of": 2 },
          edgeKeys: ["a"],
          ...extra,
        },
      ],
    });

  it("reads its ends, its count and its relations, though no brain edge has its id", () => {
    publishFolded();
    mount();
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([foldedId]) }));
    expect(shown()).toEqual(["p0 \u2192 p1 \u00b7 7 connections \u00b7 Parent Of 5, Spouse Of 2"]);
  });

  it("sits at the middle of its link and follows the nodes", () => {
    publishFolded();
    mount();
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([foldedId]) }));
    const group = [...groups.values()][0]!;
    expect(group.position.x).toBe(5);
    pool.positionData.set([40, 0, 0, 1], 4);
    act(() => frame.forEach((f) => f()));
    expect(group.position.x).toBe(20);
  });

  it("draws the double arrow and the split for a pair joined both ways", () => {
    publishFolded({ count: 8, forward: 6, reverse: 2, bidirectional: true });
    mount();
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([foldedId]) }));
    expect(shown()[0]).toBe("p0 \u2194 p1 \u00b7 8 connections (6 \u2192, 2 \u2190) \u00b7 Parent Of 5, Spouse Of 2");
  });

  it("shows nothing for a fold link the plan has let go, and nothing with the toggle off", () => {
    mount();
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([foldedId]) }));
    expect(shown()).toEqual([]);
    publishFolded();
    useLabelStore.getState().setShowEdgeLabelsOnHover(false);
    act(() => useHoverStore.setState({ hoveredEdgeKeys: new Set([foldedId]) }));
    expect(shown()).toEqual([]);
  });
});
