// @vitest-environment jsdom
import { OrthographicCamera } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { liveNodePositionRef } from "./liveNodePositionRef";
import { changeWalkDepth, toggleWalkHideRest, useDirectedWalkStore, walkSelectionInDirection } from "./walkSelection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

// A frustum spanning world x/y in [-10, 10], looking down -Z, so screen positions read as world ones.
const makeCamera = (): OrthographicCamera => {
  const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 2000);
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
};

// a links out to l, p (its `up` parent) and r; c links in to a (a is c's parent).
const WORLD: Record<string, { x: number; y: number; z: number }> = {
  a: { x: 0, y: 0, z: 0 },
  l: { x: -5, y: 1, z: 0 },
  p: { x: 0, y: 5, z: 0 },
  r: { x: 5, y: 1, z: 0 },
  c: { x: 0, y: -5, z: 0 },
};

const seed = () => {
  const brain = createGraphologyBrain();
  for (const id of Object.keys(WORLD)) brain.mutate.addNode(id, { id, label: `Note ${id}`, type: "note", active: true });
  const link = (s: string, t: string, type = "links_to") =>
    brain.mutate.addEdge(`${s}-${t}`, s, t, { id: `${s}-${t}`, source: s, target: t, type, active: true });
  link("a", "l");
  link("a", "p", "up");
  link("a", "r");
  link("c", "a", "up");
  useGraphStore.setState({ brain });
};

const selected = () => [...getSelectedNodeIds()].sort();
const walk = () => useDirectedWalkStore.getState().walk;
const picked = () => {
  const w = walk();
  return w ? (w.choices.ids[w.choices.pick] ?? null) : null;
};

beforeEach(() => {
  seed();
  liveNodePositionRef.current = (id) => WORLD[id] ?? null;
  useCameraControlsStore.setState({ cameraControls: { camera: makeCamera() } as unknown as CameraControlsImpl });
  selectNode("a", "replace");
});

afterEach(() => {
  useSelectionStore.getState().clear();
  useNamedQueryStore.getState().clear();
  useDirectedWalkStore.setState({ walk: null });
  useOntologyPreviewStore.getState().clearAll();
  useCameraControlsStore.setState({ cameraControls: null });
  liveNodePositionRef.current = null;
});

describe("walkSelectionInDirection: the directed walk", () => {
  it("Up steps forward to the up parent, frames the walk there, and picks again there", () => {
    const intents = vi.spyOn(useInteractionHubStore.getState(), "dispatchIntent");
    walkSelectionInDirection("ArrowUp");
    expect(selected()).toEqual(["p"]);
    // The trail, a then p; p links nowhere forward, so nothing more is in reach.
    expect(intents).toHaveBeenLastCalledWith({ type: "cameraFocus", mode: "manual", target: { type: "nodes", ids: ["a", "p"], tight: true } });
    expect(walk()).toMatchObject({ anchor: "p", heading: "forward", choices: { ids: [], pick: -1 } });
    intents.mockRestore();
  });

  it("Left and Right move the pick, left to right on screen, wrapping, and the preview shows it and its link", () => {
    walkSelectionInDirection("ArrowRight");
    expect(walk()?.choices.ids).toEqual(["l", "p", "r"]);
    expect(picked()).toBe("r");
    expect([...useOntologyPreviewStore.getState().previewedNodeIds]).toEqual(["r"]);
    expect([...useOntologyPreviewStore.getState().previewedEdgeKeys]).toEqual(["a-r"]);
    walkSelectionInDirection("ArrowRight");
    expect(picked()).toBe("l");
    walkSelectionInDirection("ArrowLeft");
    expect(picked()).toBe("r");
    expect(selected()).toEqual(["a"]);
    walkSelectionInDirection("ArrowUp");
    expect(selected()).toEqual(["r"]);
  });

  it("Down turns the heading to the incoming links, and Up follows one back", () => {
    walkSelectionInDirection("ArrowDown");
    expect(walk()).toMatchObject({ anchor: "a", heading: "back", choices: { ids: ["c"], pick: 0 } });
    walkSelectionInDirection("ArrowUp");
    expect(selected()).toEqual(["c"]);
    expect(walk()?.heading).toBe("back");
    walkSelectionInDirection("ArrowDown");
    expect(walk()).toMatchObject({ anchor: "c", heading: "forward", choices: { ids: ["a"] } });
  });

  it("Up with no choices moves nothing", () => {
    selectNode("l", "replace");
    walkSelectionInDirection("ArrowUp");
    expect(selected()).toEqual(["l"]);
    expect(walk()).toMatchObject({ anchor: "l", choices: { ids: [], pick: -1 } });
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
  });

  it("ends when the selection moves elsewhere, and takes its preview with it", () => {
    walkSelectionInDirection("ArrowRight");
    selectNode("c", "replace");
    expect(walk()).toBeNull();
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
    // A new walk starts forward.
    walkSelectionInDirection("ArrowDown");
    walkSelectionInDirection("ArrowDown");
    walkSelectionInDirection("ArrowUp");
    selectNode("l", "replace");
    walkSelectionInDirection("ArrowLeft");
    expect(walk()?.heading).toBe("forward");
  });

  it("Shift+Up adds the pick to the selection and walks on from it", () => {
    walkSelectionInDirection("ArrowUp", { extend: true });
    expect(selected()).toEqual(["a", "p"]);
    expect(walk()?.anchor).toBe("p");
  });

  it("orders by id when nothing is on screen yet, and still picks the up parent", () => {
    useCameraControlsStore.setState({ cameraControls: null });
    walkSelectionInDirection("ArrowLeft");
    expect(walk()?.choices.ids).toEqual(["l", "p", "r"]);
    expect(picked()).toBe("l");
  });

  it("does nothing for another key, with nothing selected, or (without Shift) with several selected", () => {
    walkSelectionInDirection("a");
    expect(walk()).toBeNull();
    useSelectionStore.getState().clear();
    walkSelectionInDirection("ArrowUp");
    selectNode(["a", "c"], "replace");
    walkSelectionInDirection("ArrowUp");
    expect(walk()).toBeNull();
    expect(selected()).toEqual(["a", "c"]);
  });
});

describe("the camera frames the whole walk (obsidian-demo 153)", () => {
  const framed = (intents: ReturnType<typeof vi.spyOn>) => {
    const last = intents.mock.calls.at(-1)?.[0] as { target: { type: string; ids?: string[] } } | undefined;
    return last?.target.type === "nodes" ? [...(last.target.ids ?? [])].sort() : null;
  };

  it("frames the walk's node and its reach when the walk starts, and not when the pick moves", () => {
    const intents = vi.spyOn(useInteractionHubStore.getState(), "dispatchIntent");
    walkSelectionInDirection("ArrowRight");
    expect(framed(intents)).toEqual(["a", "l", "p", "r"]);
    const calls = intents.mock.calls.length;
    walkSelectionInDirection("ArrowRight");
    expect(intents.mock.calls.length).toBe(calls);
    intents.mockRestore();
  });

  it("frames the trail and the reach along the new heading after a turn, and a deeper reach on plus", () => {
    const intents = vi.spyOn(useInteractionHubStore.getState(), "dispatchIntent");
    walkSelectionInDirection("ArrowDown");
    expect(framed(intents)).toEqual(["a", "c"]);
    walkSelectionInDirection("ArrowUp");
    // At c heading back: the trail a, c; nothing links into c.
    expect(framed(intents)).toEqual(["a", "c"]);
    walkSelectionInDirection("ArrowDown");
    changeWalkDepth(1);
    // At c heading forward, two steps: a, then l, p and r.
    expect(framed(intents)).toEqual(["a", "c", "l", "p", "r"]);
    intents.mockRestore();
  });
});

describe("the walk's trail, reach and hide (obsidian-demo 153)", () => {
  it("starts a trail at the walk's node and adds each step Up takes, the link and the node reached", () => {
    walkSelectionInDirection("ArrowRight");
    expect(walk()?.trail).toEqual({ nodeIds: ["a"], edgeKeys: [] });
    walkSelectionInDirection("ArrowUp");
    expect(walk()?.trail).toEqual({ nodeIds: ["a", "r"], edgeKeys: ["a-r"] });
    // Turning and following back adds the link taken backwards.
    walkSelectionInDirection("ArrowDown");
    walkSelectionInDirection("ArrowUp");
    expect(walk()).toMatchObject({ anchor: "a", trail: { nodeIds: ["a", "r", "a"], edgeKeys: ["a-r", "a-r"] } });
  });

  it("starts a fresh trail, reach and fade when the walk starts again at another node", () => {
    walkSelectionInDirection("ArrowUp");
    changeWalkDepth(1);
    toggleWalkHideRest();
    selectNode("c", "replace");
    walkSelectionInDirection("ArrowLeft");
    expect(walk()).toMatchObject({ anchor: "c", trail: { nodeIds: ["c"], edgeKeys: [] }, depth: 1, hideRest: false });
  });

  it("keeps the reach and the hide across steps, and plus and minus stay within 1 to 5", () => {
    walkSelectionInDirection("ArrowLeft");
    expect(walk()).toMatchObject({ depth: 1, hideRest: false });
    changeWalkDepth(-1);
    expect(walk()?.depth).toBe(1);
    for (let i = 0; i < 7; i += 1) changeWalkDepth(1);
    expect(walk()?.depth).toBe(5);
    changeWalkDepth(-1);
    toggleWalkHideRest();
    walkSelectionInDirection("ArrowUp");
    expect(walk()).toMatchObject({ depth: 4, hideRest: true });
    toggleWalkHideRest();
    expect(walk()?.hideRest).toBe(false);
  });

  it("plus, minus and the hide do nothing without a walk", () => {
    changeWalkDepth(1);
    toggleWalkHideRest();
    expect(walk()).toBeNull();
  });

  it("clears the trail, the reach and the hide when the walk ends (Escape or a click elsewhere)", () => {
    walkSelectionInDirection("ArrowUp");
    changeWalkDepth(1);
    toggleWalkHideRest();
    useSelectionStore.getState().clear();
    expect(walk()).toBeNull();
    selectNode("p", "replace");
    walkSelectionInDirection("ArrowDown");
    expect(walk()).toMatchObject({ trail: { nodeIds: ["p"], edgeKeys: [] }, depth: 1, hideRest: false });
  });
});
