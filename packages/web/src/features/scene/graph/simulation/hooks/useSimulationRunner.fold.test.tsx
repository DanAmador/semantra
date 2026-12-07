// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useMemo, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import {
  GraphProjectionRuntimeProvider,
  type GraphProjectionRuntime,
} from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useSimulationRunner } from "@/features/scene/graph/simulation/hooks/useSimulationRunner";
import { useSimulationStore, type SimulationNode } from "@/features/scene/graph/simulation/state";
import { __resetScenePositionMemoryForTest } from "@/features/scene/graph/simulation/state/scenePositionMemory";
import { useNodeEdgeCount } from "@/features/scene/graph/view/Graph/hooks/useNodeEdgeCount";
import { useGraphProjection } from "@/features/scene/graph/view/Graph/projection/useGraphProjection";

/**
 * A fold press keeps the node set (a hide is not a removal) but adds and takes away fold links, and
 * sizes the hubs: the simulation has to be rebuilt for both, or the worker never gets the links and
 * the hubs lose their springs (ticket 044). The same real chain as the membership test, with the
 * derivation that writes the fold.
 */
const Scene = () => {
  useDerivationSync();
  useNodeEdgeCount();
  useSimulationRunner();
  return null;
};

const Harness = () => {
  const { graphProjection, projectionRef } = useGraphProjection();
  const nodeLookupRef = useRef(new Map<string, SimulationNode>());
  const renderedEdgeTopologyVersionRef = useRef(0);
  const simulationTopologyVersionRef = useRef(0);
  renderedEdgeTopologyVersionRef.current = graphProjection.structureVersion;
  simulationTopologyVersionRef.current = graphProjection.topologyVersion;
  const runtime = useMemo<GraphProjectionRuntime>(
    () => ({ projectionRef, nodeLookupRef, renderedEdgeTopologyVersionRef, simulationTopologyVersionRef }),
    [projectionRef]
  );
  return (
    <GraphProjectionRuntimeProvider value={runtime}>
      <Scene />
    </GraphProjectionRuntimeProvider>
  );
};

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
const settle = async () => {
  await wait(40);
  await wait(160);
};

const seed = () => {
  const brain = createGraphologyBrain();
  const nodes = [
    ["a1", "A"], ["a2", "A"], ["a3", "A"], ["b1", "B"], ["b2", "B"], ["b3", "B"], ["x1", ""],
  ] as const;
  for (const [id, group] of nodes) {
    brain.mutate.addNode(id, { id, label: id, type: "Func", active: true, sourceId: "t", properties: group ? { group } : {} });
  }
  const links = [["a1", "a2"], ["a2", "a3"], ["a1", "a3"], ["b1", "b2"], ["b2", "b3"], ["b1", "b3"], ["a1", "b1"], ["a3", "b2"], ["a2", "x1"]];
  links.forEach(([source, target], index) => {
    brain.mutate.addEdge(`e${index}`, source!, target!, { id: `e${index}`, source: source!, target: target!, type: "calls", active: true, sourceId: "t" });
  });
  return brain;
};

const foldedLinks = () => (useSimulationStore.getState().simulationLayout?.linkRelations ?? []).filter((relation) => relation === "folded").length;
const press = async (fold: { layer: number } | null) => {
  const id = liveGroupingLine(useNamedQueryStore.getState().queries)!.id;
  await act(async () => {
    await runQueryCommand({ family: "grouping", kind: "setFold", id, fold });
  });
  await settle();
};

describe("useSimulationRunner rebuilds for a fold", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: seed() });
    useSimulationStore.setState({ simulation: null, nodeLookup: new Map(), simulationVersion: 0, simulationLayout: null });
    __resetScenePositionMemoryForTest();
  });

  afterEach(() => {
    cleanup();
    useNamedQueryStore.getState().clear();
    useSimulationStore.setState({ simulation: null, nodeLookup: new Map() });
  });

  it("gives the worker's layout the fold links, and the node copies the hub's size, then takes them away", async () => {
    render(<Harness />);
    await settle();
    act(() => {
      setLiveGrouping({ keys: [{ kind: "field", field: "group" }] });
    });
    await settle();
    expect(foldedLinks()).toBe(0);
    const nodesBefore = useSimulationStore.getState().nodeLookup.size;

    await press({ layer: 1 });
    // A and B fold: the node set is the same (a hide is not a removal), the fold links are new.
    expect(useSimulationStore.getState().nodeLookup.size).toBe(nodesBefore);
    // A to B (two source links a1-b1, a3-b2 remapped to the hubs), A to x1: three links, one of them direct.
    expect(foldedLinks()).toBeGreaterThan(0);
    const hubs = [...useSimulationStore.getState().nodeLookup.values()].filter((node) => (node as { foldMemberCount?: number }).foldMemberCount === 3);
    expect(hubs).toHaveLength(2);

    await press(null);
    expect(foldedLinks()).toBe(0);
    expect([...useSimulationStore.getState().nodeLookup.values()].some((node) => (node as { foldMemberCount?: number }).foldMemberCount !== undefined)).toBe(false);
  });
});
