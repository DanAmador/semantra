import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { HELD_CONSTRAINT_FLAG, NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import {
  useSimulationStore,
  type SimulationLink,
  type SimulationNode,
} from "@/features/scene/graph/simulation/state";
import {
  __resetScenePositionMemoryForTest,
  recallRememberedPosition,
} from "@/features/scene/graph/simulation/state/scenePositionMemory";
import { useSimulationConfigStore } from "@/shared/store";

/**
 * #75 through the real `simulationCreate`: each call is one topology rebuild (a Query toggled off
 * or on), and `settle` stands in for the worker, which keeps the live layout's positions current
 * (`useSimulationWorker`).
 */
const rebuild = (ids: readonly string[], links: readonly [string, string][] = []) =>
  useSimulationStore.getState().simulationCreate(
    ids.map((id) => ({ id, label: id }) as SimulationNode),
    links.map(([source, target]) => ({ id: `${source}-${target}`, source, target }) as unknown as SimulationLink),
  );

const settle = (id: string, position: { x: number; y: number; z: number }) => {
  const layout = useSimulationStore.getState().simulationLayout!;
  const offset = layout.nodeIndexById.get(id)! * NODE_STRIDE;
  layout.positions.set([position.x, position.y, position.z], offset);
};

const positionOf = (id: string) => {
  const layout = useSimulationStore.getState().simulationLayout!;
  const offset = layout.nodeIndexById.get(id)! * NODE_STRIDE;
  return { x: layout.positions[offset]!, y: layout.positions[offset + 1]!, z: layout.positions[offset + 2]! };
};

const expectAt = (id: string, expected: { x: number; y: number; z: number }) => {
  const actual = positionOf(id);
  expect(actual.x, `${id}.x`).toBeCloseTo(expected.x, 3);
  expect(actual.y, `${id}.y`).toBeCloseTo(expected.y, 3);
  expect(actual.z, `${id}.z`).toBeCloseTo(expected.z, 3);
};

const HOME = { x: 500, y: -300, z: 40 };

describe("position memory in simulationCreate (#75)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useSimulationStore.setState({
      simulation: null,
      nodeLookup: new Map(),
      simulationVersion: 0,
      simulationLayout: null,
      layoutMode: "force",
    });
    useSimulationConfigStore.getState().setDimensionality(3);
    __resetScenePositionMemoryForTest();
  });

  afterEach(() => {
    useSimulationConfigStore.getState().setDimensionality(3);
    __resetScenePositionMemoryForTest();
  });

  it("a node removed then re-added comes back at its last spot", () => {
    rebuild(["a", "b", "c"], [["a", "c"]]);
    settle("c", HOME);
    rebuild(["a", "b"]);
    rebuild(["a", "b", "c"], [["a", "c"]]);
    expectAt("c", HOME);
  });

  it("remembers through other rebuilds while the node is away", () => {
    rebuild(["a", "b", "c"]);
    settle("c", HOME);
    rebuild(["a", "b"]);
    rebuild(["a", "b", "d"]);
    rebuild(["a", "d"]);
    rebuild(["a", "d", "c"]);
    expectAt("c", HOME);
  });

  it("a node back in the Scene is the live layout's again: its old spot is dropped", () => {
    rebuild(["a", "c"]);
    settle("c", HOME);
    rebuild(["a"]);
    expect(recallRememberedPosition("c")).toBeDefined();
    rebuild(["a", "c"]);
    expect(recallRememberedPosition("c")).toBeUndefined();

    // Its next departure leaves its new spot behind.
    const moved = { x: -80, y: 90, z: -10 };
    settle("c", moved);
    rebuild(["a"]);
    rebuild(["a", "c"]);
    expectAt("c", moved);
  });

  it("in 2D, comes back on the flattening plane", () => {
    rebuild(["a", "c"]);
    settle("c", HOME);
    rebuild(["a"]);
    useSimulationConfigStore.getState().setDimensionality(2);
    rebuild(["a", "c"]);
    expectAt("c", { x: HOME.x, y: HOME.y, z: 0 });
  });

  it("clearing the Scene forgets every spot, and the nodes the clear removes are not remembered", () => {
    rebuild(["a", "b", "c"]);
    settle("a", { x: 11, y: 12, z: 13 });
    settle("c", HOME);
    rebuild(["a", "b"]);
    expect(recallRememberedPosition("c")).toBeDefined();

    // A workspace load: `resetScene` clears the brain, then the runner rebuilds the empty Scene.
    useGraphStore.getState().brain.mutate.clear();
    rebuild([]);
    expect(recallRememberedPosition("a")).toBeUndefined();
    expect(recallRememberedPosition("c")).toBeUndefined();

    rebuild(["a", "c"]);
    expect(positionOf("a")).not.toEqual({ x: 11, y: 12, z: 13 });
    expect(positionOf("c")).not.toEqual(HOME);
  });

  it("after a clear, departures are remembered again from the next Scene on", () => {
    rebuild(["a", "b"]);
    useGraphStore.getState().brain.mutate.clear();
    rebuild([]);
    rebuild(["a", "c"]);
    settle("c", HOME);
    rebuild(["a"]);
    rebuild(["a", "c"]);
    expectAt("c", HOME);
  });

  it("switching layout mode forgets every spot: the new mode rearranges the whole Scene", () => {
    rebuild(["a", "c"]);
    settle("c", HOME);
    rebuild(["a"]);
    useSimulationStore.setState({ layoutMode: "cluster" });
    useSimulationStore.setState({ layoutMode: "force" });
    rebuild(["a", "c"]);
    expect(positionOf("c")).not.toEqual(HOME);
  });
});

describe("held nodes in simulationCreate (#109)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useSimulationStore.setState({
      simulation: null,
      nodeLookup: new Map(),
      simulationVersion: 0,
      simulationLayout: null,
      layoutMode: "force",
    });
    useSimulationConfigStore.getState().setDimensionality(3);
  });

  afterEach(() => {
    useSimulationConfigStore.setState({ heldNodeIds: new Set() });
  });

  it("a node a drag let go of is still held from a rebuilt topology's first tick", () => {
    rebuild(["a", "b"]);
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["b", "gone"]) });
    rebuild(["a", "b", "c"]);
    const layout = useSimulationStore.getState().simulationLayout!;
    const flagOf = (id: string) => layout.fixed[layout.nodeIndexById.get(id)! * NODE_STRIDE + 3];
    expect(flagOf("b")).toBe(HELD_CONSTRAINT_FLAG);
    expect(flagOf("a")).toBe(0);
    expect(flagOf("c")).toBe(0);
  });

  it("a held node that leaves the Scene loses its hold, so it joins the layout when it is back", () => {
    rebuild(["a", "b"]);
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["b"]) });
    rebuild(["a"]);
    expect(useSimulationConfigStore.getState().heldNodeIds.size).toBe(0);
    rebuild(["a", "b"]);
    const layout = useSimulationStore.getState().simulationLayout!;
    expect(layout.fixed[layout.nodeIndexById.get("b")! * NODE_STRIDE + 3]).toBe(0);
  });

  it("lets a departed node's hold go once the new layout is stored, so the constraints post against it", () => {
    rebuild(["a", "b"]);
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["b"]) });
    // The constraint posting subscribes to the store and posts at once (`useDragConstraintPosting`).
    const layoutsSeen: Array<readonly string[] | undefined> = [];
    const unsubscribe = useSimulationConfigStore.subscribe((state, previous) => {
      if (state.heldNodeIds !== previous.heldNodeIds) {
        layoutsSeen.push(useSimulationStore.getState().simulationLayout?.nodeIds);
      }
    });
    rebuild(["a"]);
    unsubscribe();
    expect(layoutsSeen).toEqual([["a"]]);
  });
});
