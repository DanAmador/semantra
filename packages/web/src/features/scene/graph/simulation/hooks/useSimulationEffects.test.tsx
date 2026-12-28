// @vitest-environment jsdom
// How the simulation answers Groupings and pins (#126, #109): a Grouping result wakes the layout
// only when it changes the Groups the layout follows; a Grouping re-layout lets held nodes go, and
// so does an unpin, however the pin is painted.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The grouping Worker, held: each call answers (or fails) only when the test says. */
const held = vi.hoisted(() => ({
  calls: [] as Array<{ answer: () => void; refuse: () => void }>,
  postConstraints: vi.fn(),
}));

vi.mock("@/features/scene/derivation/groupings/groupingAlgorithmRunner", async () => {
  const { groupingAlgorithmTasks } = await import("@/features/scene/derivation/groupings/groupingAlgorithmTasks");
  const runner: TaskRunner<typeof Tasks> = {
    offloads: () => true,
    stop: () => undefined,
    run: (task, input) =>
      new Promise((resolve, reject) => {
        held.calls.push({
          answer: () => resolve(groupingAlgorithmTasks[task](input) as never),
          refuse: () => reject(new Error("The background worker stopped; try again.")),
        });
      }),
  };
  return { groupingAlgorithmRunner: runner };
});
// The scene's runtime providers and the worker posting are not under test.
vi.mock("@/features/scene/graph/runtime/GraphProjectionRuntime", () => ({
  useGraphProjectionRuntime: () => ({ simulationTopologyVersionRef: { current: 0 } }),
}));
vi.mock("@/features/scene/graph/simulation/hooks/useSimulationControllers", () => ({
  useSimulationControllers: () => ({ postConstraints: held.postConstraints }),
}));
vi.mock("@/features/scene/graph/simulation/hooks/controllers/useSimulationTopologyController", () => ({
  useSimulationTopologyController: () => {},
}));
vi.mock("@/features/scene/graph/simulation/hooks/posting/useGravitySinkDragForcePosting", () => ({
  useGravitySinkDragForcePosting: () => {},
}));
vi.mock("@/features/scene/graph/simulation/hooks/posting/useProjectionFocusForcePosting", () => ({
  useProjectionFocusForcePosting: () => {},
}));

import { useSimulationEffects } from "./useSimulationEffects";
import type { SimulationForceRefs } from "./useSimulationState";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { groupingAlgorithmTasks as Tasks } from "@/features/scene/derivation/groupings/groupingAlgorithmTasks";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { groupingRegionCount } from "@/features/shell/console/groupCounts";
import type { TaskRunner } from "@/shared/lib/offThread";
import { useSimulationConfigStore } from "@/shared/store";

// Two cliques of four joined by one link.
const ids = ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4"];
const PAYLOAD = {
  nodes: ids.map((id) => ({ id, label: id, type: id.startsWith("a") ? "left" : "right", properties: {} })),
  links: [
    ...["a", "b"].flatMap((side) =>
      [
        [1, 2],
        [1, 3],
        [1, 4],
        [2, 3],
        [2, 4],
        [3, 4],
      ].map(([x, y]) => ({ id: `${side}${x}-${side}${y}`, source: `${side}${x}`, target: `${side}${y}`, type: "links" }))
    ),
    { id: "a4-b1", source: "a4", target: "b1", type: "links" },
  ],
};

const COMPONENTS = { kind: "algorithm" as const, algorithm: "components" as const };

const brain = () => useGraphStore.getState().brain;
const heldNodeIds = () => useSimulationConfigStore.getState().heldNodeIds;

let pulse = vi.fn();
const pulses = () => pulse.mock.calls.map(([reason]) => reason as string);
const applyForces = vi.fn();

const renderEffects = () => {
  const simulationState = {
    latestApplyForcesRef: { current: applyForces },
    prevSimulationRef: { current: null },
  } as unknown as SimulationForceRefs;
  return renderHook(() => useSimulationEffects({ simulationState }));
};

/** Answers (or fails) every held call, then lets the landings' callbacks run. */
const settleCalls = async (how: "answer" | "refuse" = "answer") => {
  await act(async () => {
    for (const call of held.calls.splice(0)) call[how]();
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  });
};

/** Lets the once-per-frame work run. */
const nextFrame = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

/** Paints `isPinned` as derivation does: one bulk write, whatever changed. */
const paintPins = (pinned: readonly string[]) =>
  act(() => {
    brain().updateEachNode(
      (id, attributes) => {
        const isPinned = pinned.includes(id);
        return attributes.isPinned === isPinned || (!isPinned && attributes.isPinned === undefined)
          ? attributes
          : { ...attributes, isPinned };
      },
      { attributes: ["isPinned"] }
    );
  });

beforeEach(async () => {
  held.calls.length = 0;
  held.postConstraints.mockClear();
  applyForces.mockClear();
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().resetScene();
  await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });
  pulse = vi.fn();
  useSimulationStore.setState({ layoutMode: "cluster", simulationLayout: null, pulseSimulation: pulse });
  useSimulationConfigStore.setState({ heldNodeIds: new Set() });
});

afterEach(() => {
  cleanup();
});

describe("a Grouping result landing (#126)", () => {
  it("wakes the layout when it changes the Groups the layout follows, and not for another scope's result", async () => {
    // A switched-off line on part of the graph, then the line the layout follows.
    const scoped = { keys: [COMPONENTS], scope: byId(["a1", "a2", "a3", "a4"]) };
    seedDrawnGrouping(scoped, { enabled: false });
    setLiveGrouping({ keys: [COMPONENTS] });
    renderEffects();
    expect(held.calls).toHaveLength(1);

    await settleCalls();
    await nextFrame();
    expect(pulses()).toEqual(["grouping-ready"]);
    expect(applyForces.mock.invocationCallOrder.at(-1)!).toBeLessThan(pulse.mock.invocationCallOrder[0]!);

    // The switched-off line's count asks for its own scope's result: same algorithm, other Groups.
    expect(groupingRegionCount(brain(), scoped)).toBe("counting");
    expect(held.calls).toHaveLength(1);
    await settleCalls();
    await nextFrame();
    expect(pulses()).toEqual(["grouping-ready"]);
  });

  it("leaves the Scene still when the algorithm fails", async () => {
    setLiveGrouping({ keys: [COMPONENTS] });
    renderEffects();
    await settleCalls("refuse");
    await nextFrame();
    expect(pulses()).toEqual([]);
  });

  it("lets held nodes go when it moves the layout, and keeps them when it does not", async () => {
    const scoped = { keys: [COMPONENTS], scope: byId(["a1", "a2", "a3", "a4"]) };
    seedDrawnGrouping(scoped, { enabled: false });
    setLiveGrouping({ keys: [COMPONENTS] });
    renderEffects();
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["a1"]) });
    await settleCalls();
    expect(heldNodeIds().size).toBe(0);

    useSimulationConfigStore.setState({ heldNodeIds: new Set(["b1"]) });
    groupingRegionCount(brain(), scoped);
    await settleCalls();
    expect([...heldNodeIds()]).toEqual(["b1"]);
  });
});

describe("a Grouping re-layout lets held nodes go (#109)", () => {
  it("when the line the layout follows changes", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    renderEffects();
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["a1"]) });

    act(() => {
      setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    });

    expect(heldNodeIds().size).toBe(0);
    expect(pulses()).toContain("arrange-changed");
  });

  it("when the group cohesion knob moves", () => {
    renderEffects();
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["a1"]) });

    act(() => {
      useSimulationConfigStore.getState().setGroupCohesion01(0.9);
    });

    expect(heldNodeIds().size).toBe(0);
    expect(pulses()).toContain("cohesion-changed");
  });
});

describe("pins (#109)", () => {
  it("posts a pin change painted in bulk, and an unpin lets the node's hold go too", async () => {
    renderEffects();
    paintPins(["a1"]);
    await nextFrame();
    expect(pulses()).toEqual(["pin-changed"]);
    expect(held.postConstraints).toHaveBeenCalledTimes(1);

    // Derivation paints on every recompute (a hover): no pin changed, nothing is posted.
    useSimulationConfigStore.setState({ heldNodeIds: new Set(["a1", "b1"]) });
    paintPins(["a1"]);
    await nextFrame();
    expect(pulses()).toEqual(["pin-changed"]);

    paintPins([]);
    await nextFrame();
    expect([...heldNodeIds()]).toEqual(["b1"]);
    expect(pulses()).toEqual(["pin-changed", "pin-changed"]);
    expect(held.postConstraints).toHaveBeenCalledTimes(3);
  });
});
