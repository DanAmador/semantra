// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EdgeState } from "../Edges/edgeConstants";

import { AttributeAccumulator } from "./AttributeAccumulator";
import { nodePayloadToInteractionPatch } from "./graphPayloadToVisualPatch";
import { GraphFrameSync } from "./GraphFrameSync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore, type NodeAttributesUpdatedPayload } from "@/entities/brain/store";
import { pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphVisualRuntimeProvider } from "@/features/scene/graph/runtime/GraphVisualRuntime";

/**
 * A shown path's fade (#237) and its stop rings (#236), from the query set to the states the
 * buffers draw: the real derivation authority paints the brain and the real frame sync carries it
 * into the accumulator. No frames run; the accumulator's state is what the next frame would write.
 */

vi.mock("@react-three/fiber", () => ({ useFrame: () => {} }));

afterEach(() => {
  cleanup();
  useNamedQueryStore.getState().clear();
  useSelectionStore.getState().clear();
});

/** a - b - c - x, and a stray link a-c the path through a, b and c does not take. */
const scene = () => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  for (const [s, t] of [["a", "b"], ["b", "c"], ["c", "x"], ["a", "c"]] as const) {
    brain.mutate.addEdge(`${s}-${t}`, s, t, { id: `${s}-${t}`, source: s, target: t, type: "contact", active: true });
  }
  return brain;
};

const pathQuery = (): NamedQuery =>
  ({
    id: "path:1",
    handle: "path_1",
    label: "Path",
    origin: "user",
    action: "highlight",
    target: "both",
    enabled: true,
    producer: { kind: "pipeline", source: pathThrough([["a"], ["b"], ["c"]]), effectors: [] },
  }) as NamedQuery;

const Derivation = () => {
  useDerivationSync();
  return null;
};

const mount = () => {
  const brain = scene();
  useGraphStore.setState({ brain });
  const accumulator = new AttributeAccumulator();
  const ref = <T,>(current: T) => ({ current });
  render(
    <GraphProjectionRuntimeProvider
      value={{
        projectionRef: ref(null as never),
        nodeLookupRef: ref(new Map()),
        renderedEdgeTopologyVersionRef: ref(0),
        simulationTopologyVersionRef: ref(0),
      }}
    >
      <GraphRenderRuntimeProvider value={{ nodePositionVersionRef: ref(0) } as never}>
        <GraphVisualRuntimeProvider
          value={{ nodeObjectsRef: ref(new Map()), nodeScalesRef: ref(new Map()), accumulatorRef: ref(accumulator) }}
        >
          <GraphFrameSync nodeApiRef={ref(null)} edgeApiRef={ref(null)} />
          <Derivation />
        </GraphVisualRuntimeProvider>
      </GraphRenderRuntimeProvider>
    </GraphProjectionRuntimeProvider>
  );
  return { brain, accumulator };
};

/** Lets a store change run through derivation and the frame sync's coalesced reconcile. */
const settle = (change: () => void) =>
  act(async () => {
    change();
    await Promise.resolve();
    await Promise.resolve();
  });

describe("a shown path fades the rest and rings its stops", () => {
  it("fades the nodes and links off the route, the stray link included, and lifts it when the path is off", async () => {
    const { accumulator } = mount();

    await settle(() => useNamedQueryStore.getState().upsert(pathQuery()));
    expect(accumulator.getNodeVisualState("x")).toBe("dimmed");
    expect(accumulator.getEdgeVisualState("c-x")).toBe(EdgeState.DIMMED);
    expect(accumulator.getEdgeVisualState("a-c")).toBe(EdgeState.DIMMED);
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.PATH);

    await settle(() => useNamedQueryStore.getState().setEnabled("path:1", false));
    expect(accumulator.getNodeVisualState("x")).toBe("default");
    expect(accumulator.getEdgeVisualState("a-c")).toBe(EdgeState.DEFAULT);
  });

  it("brings a selected node off the route back with its link", async () => {
    const { accumulator } = mount();
    await settle(() => useNamedQueryStore.getState().upsert(pathQuery()));
    await settle(() => useSelectionStore.getState().applyNodes(new Set(["x"])));
    expect(accumulator.getNodeVisualState("x")).toBe("active");
    expect(accumulator.getEdgeVisualState("c-x")).toBe(EdgeState.DEFAULT);
  });

  it("rings the ends and the via of a shown path, not the nodes between, and lets the rings go", async () => {
    const { brain, accumulator } = mount();

    await settle(() => useNamedQueryStore.getState().upsert(pathQuery()));
    expect(brain.graph.getNodeAttribute("a", "isPathStop")).toBe(true);
    for (const stop of ["a", "b", "c"]) expect(accumulator.isNodePathStop(stop)).toBe(true);
    expect(accumulator.isNodePathStop("x")).toBe(false);
    // A ring change asks the next frame to write the dots' texture again.
    expect(accumulator.tickNodeLerps(16).needsTextureUpdate).toBe(true);

    await settle(() => useNamedQueryStore.getState().setEnabled("path:1", false));
    expect(accumulator.isNodePathStop("a")).toBe(false);
  });

  it("keeps a selected stop's ring under its selection look", async () => {
    const { accumulator } = mount();
    await settle(() => useNamedQueryStore.getState().upsert(pathQuery()));
    await settle(() => useSelectionStore.getState().applyNodes(new Set(["a"])));
    expect(accumulator.getNodeVisualState("a")).toBe("active");
    expect(accumulator.isNodePathStop("a")).toBe(true);
  });
});

describe("the stop flag in a node's attribute event", () => {
  it("decodes isPathStop, and reads a removed flag as false", () => {
    const payload = (attributes: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      ({ key: "a", attributes, ...extra }) as unknown as NodeAttributesUpdatedPayload;
    expect(nodePayloadToInteractionPatch(payload({ isPathStop: true })).patch.isPathStop).toBe(true);
    expect(nodePayloadToInteractionPatch(payload({})).patch.isPathStop).toBeUndefined();
    expect(
      nodePayloadToInteractionPatch(payload({}, { type: "remove", name: "isPathStop" })).patch.isPathStop,
    ).toBe(false);
  });
});
