import { afterEach, describe, expect, it, vi } from "vitest";

import { D3SimulationAdapter } from "./d3Adapter/d3SimulationAdapter";
import {
  createSimulationRevisionVector,
  createSimulationUpdateEnvelope,
} from "./simulationUpdateEnvelope";
import { globalWorkerHandleRef } from "./workerHandle";
import type { WorkerInbound, WorkerOutbound } from "./workerMessages";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { DRAG_WARM_REQUEST } from "@/features/interaction/handlers/NodeDragHandler";
import { buildProjectionSimulationLayout } from "@/features/scene/graph/simulation/buffers/projectionBufferAdapter";
import { toTransferableSimulationLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { useSimulationConfigStore } from "@/shared/store";

/**
 * #185 item 1: after a drag the physics worker ticked forever (alpha 1e-26, 40 s on). It learned
 * how many warm requests were open only from a force-plan post, and the drag's last force plan
 * (the release) still counted the drag's keep-alive, which the handler cools 75 ms later. The
 * cooling reached the worker as a `setAlphaTarget` alone, so its count stayed at 1.
 *
 * Run on the real worker module with the real warm-request forwarder (`simulationStore.ts`)
 * wired to it, sending what the main thread sends for a drag.
 */
const GENERATION = 1;

const node = (id: string): SimulationNode => ({ id, label: id }) as SimulationNode;
const link = (source: string, target: string): SimulationLink =>
  ({ source, target }) as unknown as SimulationLink;

afterEach(() => {
  globalWorkerHandleRef.current = null;
  useSimulationConfigStore.getState().simulationWarmRequests.forEach((_, reason) => {
    useSimulationConfigStore.getState().coolSimulation(reason);
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the physics worker after a drag (#185)", () => {
  it("stops ticking once the drag's heat has cooled and its warm request is gone", async () => {
    vi.useFakeTimers();
    const outbound: WorkerOutbound[] = [];
    const workerScope: Pick<typeof self, "setTimeout" | "clearTimeout"> & {
      onmessage: ((event: MessageEvent<WorkerInbound>) => void) | null;
    } = {
      onmessage: null,
      setTimeout: self.setTimeout,
      clearTimeout: self.clearTimeout,
    };
    vi.stubGlobal("self", workerScope);
    vi.stubGlobal("postMessage", (msg: WorkerOutbound) => outbound.push(msg));
    // Spied before the worker module loads, on the class it will use (the one imported above).
    const ticks = vi.spyOn(D3SimulationAdapter.prototype, "tick");
    await import("./simulationWorker");
    const send = (msg: WorkerInbound) => workerScope.onmessage?.({ data: msg } as MessageEvent<WorkerInbound>);
    globalWorkerHandleRef.current = { post: send, terminate: () => {} };
    useSimulationStore.setState({ simulationVersion: GENERATION, simulationLayout: null });

    const layout = toTransferableSimulationLayout(
      buildProjectionSimulationLayout({
        nodes: ["a", "b", "c", "d"].map(node),
        links: [link("a", "b"), link("b", "c"), link("c", "d")],
        generation: GENERATION,
        dimensionality: 3,
      }),
    );
    send({
      type: "initTopology",
      generation: GENERATION,
      layout,
      dimensionality: 3,
      initialAlpha: 0.08,
      initialAlphaTarget: 0,
    });
    send({
      type: "updateRuntimeBuffers",
      envelope: createSimulationUpdateEnvelope({
        channel: "runtime",
        revisions: createSimulationRevisionVector({ generation: GENERATION, runtime: 1 }),
        payload: {
          runtime: {
            dimensionality: 3,
            nodeScales: new Float32Array(4).fill(1),
            clusterTargets: new Float32Array(16),
            semanticInfluences: {},
          },
          runtimeSignature: "runtime:1",
        },
      }),
    });
    let forcePlanRevision = 0;
    // What `useSimulationEffects` posts on each drag-state transition: the plan, with the open
    // warm requests counted from the config store at that moment.
    const postForcePlan = (interactionActive: boolean) => {
      forcePlanRevision += 1;
      send({
        type: "updateForcePlan",
        envelope: createSimulationUpdateEnvelope({
          channel: "forcePlan",
          revisions: createSimulationRevisionVector({
            generation: GENERATION,
            forcePlan: forcePlanRevision,
            runtime: 1,
          }),
          payload: {
            layers: [
              { id: "charge", type: "d3/manyBody", enabled: true, params: {}, executionTarget: "workerD3Adapter" },
            ],
            reheat: {
              currentMode: "force",
              pipelineChanged: forcePlanRevision === 1,
              pipelineShapeUnchanged: false,
              structureChanged: false,
              interactionActive,
              simulationWarmRequestCount: useSimulationConfigStore.getState().simulationWarmRequests.size,
            },
            runtimeSignature: "runtime:1",
            topologyGeneration: GENERATION,
          },
        }),
      });
    };
    postForcePlan(false);

    // The drag: its keep-alive warm request, the plan re-posted with the drag active, local heat.
    useSimulationConfigStore.getState().warmSimulation("node-drag:a", { ...DRAG_WARM_REQUEST });
    postForcePlan(true);
    send({ type: "localHeat", generation: GENERATION, sourceIndices: [0] });
    vi.advanceTimersByTime(750);
    expect(ticks.mock.calls.length).toBeGreaterThan(0);

    // The release: heat released, the plan re-posted with the drag over (the warm request is
    // still open), and the soft release cools the warm request 75 ms later.
    send({ type: "localHeat", generation: GENERATION, sourceIndices: [] });
    postForcePlan(false);
    vi.advanceTimersByTime(75);
    useSimulationConfigStore.getState().coolSimulation("node-drag:a");

    // Long enough for the drag's heat and the Scene's alpha to cool below d3's floor.
    vi.advanceTimersByTime(20_000);
    expect(outbound.some((msg) => msg.type === "settled")).toBe(true);
    const ticksWhenSettled = ticks.mock.calls.length;
    vi.advanceTimersByTime(10_000);
    expect(ticks.mock.calls.length - ticksWhenSettled).toBe(0);
  });
});
