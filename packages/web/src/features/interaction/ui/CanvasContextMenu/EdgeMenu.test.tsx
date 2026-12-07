// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EdgeMenu } from "./EdgeMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useRegisterContextMenuProviders } from "@/features/interaction/hooks/useRegisterContextMenuProviders";
import type { ContextMenuIntent } from "@/features/interaction/intents";
import { resolveContextMenuProvider } from "@/features/interaction/menus/contextMenuRegistry";
import { pickedEdgeAt, useEdgePickStore } from "@/features/interaction/state/edgePickStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { EMPTY_FOLD_PLAN, foldLinkId } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  useEdgePickStore.setState({ pending: null, last: null });
  const brain = createGraphologyBrain();
  for (const [id, label] of [["head", "Cylinder Head"], ["block", "Engine Block"]] as const) {
    brain.mutate.addNode(id, { id, label, type: "Part", active: true });
  }
  brain.mutate.addEdge("head->block", "head", "block", {
    id: "head->block",
    source: "head",
    target: "block",
    type: "interference",
    active: true,
  });
  useGraphStore.setState({ brain });
});
afterEach(() => {
  cleanup();
  publishFoldPlan(useGraphStore.getState().brain, EMPTY_FOLD_PLAN);
  vi.restoreAllMocks();
});

describe("edgePickStore", () => {
  it("answers a right press once, and a right-click near it within a moment finds the connection", () => {
    useEdgePickStore.getState().request(100, 200);
    expect(useEdgePickStore.getState().pending).toEqual({ clientX: 100, clientY: 200 });
    useEdgePickStore.getState().resolve("head->block");
    expect(useEdgePickStore.getState().pending).toBeNull();
    const at = useEdgePickStore.getState().last!.at;
    expect(pickedEdgeAt(102, 203, at + 100)).toBe("head->block");
    // Too far, too late, or nothing under it: no connection.
    expect(pickedEdgeAt(140, 200, at + 100)).toBeNull();
    expect(pickedEdgeAt(100, 200, at + 5_000)).toBeNull();
    useEdgePickStore.getState().request(100, 200);
    useEdgePickStore.getState().resolve(null);
    expect(pickedEdgeAt(100, 200)).toBeNull();
  });

  it("ignores an answer nobody asked for", () => {
    useEdgePickStore.getState().resolve("head->block");
    expect(useEdgePickStore.getState().last).toBeNull();
  });
});

describe("the relation menu's provider (#148 M5)", () => {
  const canvasClick = (x: number, y: number): ContextMenuIntent =>
    ({
      type: "contextMenu",
      target: { type: "canvas", worldPosition: { x: 0, y: 0, z: 0 } },
      modifiers: { shift: false, alt: false, ctrl: false, meta: false },
      screenPosition: { x, y },
    }) as unknown as ContextMenuIntent;

  it("opens the relation menu on a connection the right press picked, else the canvas menu", () => {
    renderHook(() => useRegisterContextMenuProviders());
    expect(resolveContextMenuProvider(canvasClick(100, 200))?.id).toBe("canvas-menu");
    useEdgePickStore.getState().request(100, 200);
    useEdgePickStore.getState().resolve("head->block");
    expect(resolveContextMenuProvider(canvasClick(101, 201))?.id).toBe("edge-menu");
  });
});

describe("EdgeMenu (#148 M5)", () => {
  const labels = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

  it("names the connection by its two ends and its relation", () => {
    render(<EdgeMenu edgeId="head->block" onClose={() => {}} />);
    expect(screen.getByText("Cylinder Head · Interference · Engine Block")).toBeTruthy();
    expect(labels()).toEqual([
      "Select both ends",
      "Frame both ends",
      "Hide this connection",
      "Hide every “Interference” link",
    ]);
  });

  it("selects both ends", () => {
    render(<EdgeMenu edgeId="head->block" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Select both ends" }));
    expect([...getSelectedNodeIds()].sort()).toEqual(["block", "head"]);
  });

  it("frames both ends through the camera focus intent", () => {
    const dispatchIntent = vi.fn();
    useInteractionHubStore.setState({ dispatchIntent });
    render(<EdgeMenu edgeId="head->block" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Frame both ends" }));
    expect(dispatchIntent).toHaveBeenCalledWith({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "nodes", ids: ["head", "block"] },
    });
  });

  it("hides this connection through its own hide Query", () => {
    render(<EdgeMenu edgeId="head->block" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide this connection" }));
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === "hide-edge:head->block")).toMatchObject({
      action: "hide",
      target: "edges",
    });
  });

  it("hides every link of its kind through the legend's edge-hide Query", () => {
    render(<EdgeMenu edgeId="head->block" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide every “Interference” link" }));
    expect(useNamedQueryStore.getState().queries.some((query) => query.id === "edge-hide:interference")).toBe(true);
  });

  it("says so when the connection is gone", () => {
    render(<EdgeMenu edgeId="nope" onClose={() => {}} />);
    expect(screen.getByText("This connection is gone")).toBeTruthy();
  });
});

describe("EdgeMenu on a fold link (ticket semantra/supernodes/045)", () => {
  const id = foldLinkId("block", "head");
  const publish = () =>
    publishFoldPlan(useGraphStore.getState().brain, {
      ...EMPTY_FOLD_PLAN,
      links: [
        {
          id,
          source: "head",
          target: "block",
          type: "folded",
          fold: true,
          count: 6,
          forward: 4,
          reverse: 2,
          bidirectional: true,
          weight: 6,
          types: { interference: 6 },
          edgeKeys: ["a", "b", "c", "d", "e", "f"],
        },
      ],
    });

  it("says what the link stands for and offers nothing to select, frame or hide", () => {
    publish();
    render(<EdgeMenu edgeId={id} onClose={() => {}} />);
    expect(screen.getByText("Cylinder Head ↔ Engine Block · 6 connections (4 →, 2 ←) · Interference")).toBeTruthy();
    expect(screen.getByText("Folded into one link. Expand to see each.")).toBeTruthy();
    expect(screen.queryAllByRole("menuitem")).toEqual([]);
  });

  it("selects nothing: no node and no edge is selected by opening it", () => {
    publish();
    render(<EdgeMenu edgeId={id} onClose={() => {}} />);
    expect([...getSelectedNodeIds()]).toEqual([]);
  });

  it("says so when the fold link has gone", () => {
    render(<EdgeMenu edgeId={id} onClose={() => {}} />);
    expect(screen.getByText("This connection is gone")).toBeTruthy();
  });
});
