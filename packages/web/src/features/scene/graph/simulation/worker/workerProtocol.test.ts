import { describe, expect, it } from "vitest";

import {
  createSimulationRevisionVector,
  createSimulationUpdateEnvelope,
  isRuntimeUnavailableForForcePlan,
  isStaleGeneration,
  isStaleRevision,
} from "./simulationUpdateEnvelope";
import {
  type WorkerInbound,
  type WorkerRuntimeData,
} from "./workerMessages";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { buildProjectionSimulationLayout } from "@/features/scene/graph/simulation/buffers/projectionBufferAdapter";
import {
  getSimulationLayoutTransferables,
  toTransferableSimulationLayout,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";

const node = (id: string): SimulationNode => ({ id, label: id }) as SimulationNode;
const link = (source: string, target: string): SimulationLink =>
  ({ source, target }) as unknown as SimulationLink;

describe("worker buffer protocol", () => {
  it("initializes topology with transferable typed buffers instead of node objects", () => {
    const layout = toTransferableSimulationLayout(
      buildProjectionSimulationLayout({
        nodes: [node("a"), node("b")],
        links: [link("a", "b")],
        generation: 1,
        dimensionality: 3,
      }),
    );
    const message: WorkerInbound = {
      type: "initTopology",
      generation: 1,
      dimensionality: 3,
      layout,
      initialAlpha: 0.08,
      initialAlphaTarget: 0,
    };

    expect(message.layout.positions).toBeInstanceOf(Float32Array);
    expect(message.layout.links).toBeInstanceOf(Uint32Array);
    expect("nodes" in message).toBe(false);
    expect(getSimulationLayoutTransferables(layout)).toHaveLength(5);
  });

  it("sends runtime and force plan updates without topology buffers", () => {
    const runtime: WorkerRuntimeData = {
      dimensionality: 3,
      nodeScales: new Float32Array([1, 2]),
      clusterTargets: new Float32Array(8),
      semanticInfluences: {
        semanticSinks: new Float32Array([0.1, 0.9]),
      },
    };
    const runtimeMessage: WorkerInbound = {
      type: "updateRuntimeBuffers",
      envelope: createSimulationUpdateEnvelope({
        channel: "runtime",
        revisions: createSimulationRevisionVector({
          generation: 2,
          topology: 2,
          runtime: 1,
        }),
        payload: { runtime, runtimeSignature: "runtime:2" },
      }),
    };
    const planMessage: WorkerInbound = {
      type: "updateForcePlan",
      envelope: createSimulationUpdateEnvelope({
        channel: "forcePlan",
        revisions: createSimulationRevisionVector({
          generation: 2,
          topology: 2,
          forcePlan: 1,
          runtime: 1,
        }),
        payload: {
          layers: [{
            id: "charge",
            type: "d3/manyBody",
            enabled: true,
            params: {},
            executionTarget: "workerD3Adapter",
          }],
          reheat: {
            currentMode: "force",
            pipelineChanged: true,
            pipelineShapeUnchanged: false,
            structureChanged: false,
            interactionActive: false,
            simulationWarmRequestCount: 0,
          },
          runtimeSignature: "runtime:2",
          topologyGeneration: 2,
        },
      }),
    };

    expect(runtimeMessage.type).toBe("updateRuntimeBuffers");
    expect(planMessage.type).toBe("updateForcePlan");
    expect("layout" in runtimeMessage).toBe(false);
    expect("layout" in planMessage).toBe(false);
    expect("runtimeRevision" in runtimeMessage).toBe(false);
    expect("forcePlanRevision" in planMessage).toBe(false);
    expect(runtimeMessage.envelope.payload.runtime.nodeScales).toBe(runtime.nodeScales);
    expect(planMessage.envelope.payload.layers).toHaveLength(1);
  });

  it("evaluates stale envelopes from one revision vector", () => {
    const revisions = createSimulationRevisionVector({
      generation: 2,
      topology: 2,
      forcePlan: 4,
      runtime: 3,
      constraints: 5,
    });

    expect(isStaleGeneration(revisions, 3)).toBe(true);
    expect(isStaleRevision(revisions.forcePlan, 4)).toBe(true);
    expect(isStaleRevision(revisions.constraints, 4)).toBe(false);
    expect(isRuntimeUnavailableForForcePlan(revisions, 2)).toBe(true);
    expect(isRuntimeUnavailableForForcePlan(revisions, 3)).toBe(false);
  });
});
