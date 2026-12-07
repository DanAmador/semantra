import { Color, InstancedMesh, Matrix4, Object3D, SphereGeometry, MeshBasicMaterial } from "three";
import { describe, expect, it, vi } from "vitest";

import type { NodeUpdateBatch } from "../../../Coordinator/types";
import { NodeGpuPool } from "../../NodeGpuPool";
import { applyNodeGeometryUpdates, type NodeGeometryFrameState } from "../applyNodeGeometryUpdates";
import { resizeInstancedMesh } from "../resizeInstancedMesh";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

const emptyBatch = (): NodeUpdateBatch => ({
  colors: new Map(),
  opacities: new Map(),
  emissives: new Map(),
  scales: new Map(),
  labelScales: new Map(),
  needsTextureUpdate: false,
  needsMatrixUpdate: false,
  needsColorUpdate: false,
  needsLabelUpdate: false,
});

const STYLE = { opacity: 1, emissive: 0, sizeMultiplier: 1, labelScale: 0, state: "default" } as unknown as NodeStyle;

const newMesh = (count: number) => new InstancedMesh(new SphereGeometry(1), new MeshBasicMaterial(), count);

describe("resizeInstancedMesh", () => {
  it("grows the instance matrices and colours, keeping what was written", () => {
    const mesh = newMesh(4);
    mesh.setMatrixAt(3, new Matrix4().makeTranslation(7, 8, 9));
    mesh.setColorAt(2, new Color(0.25, 0.5, 0.75));
    const dispose = vi.fn();
    mesh.addEventListener("dispose", dispose);

    resizeInstancedMesh(mesh, 16);

    expect(mesh.instanceMatrix.count).toBe(16);
    expect(mesh.instanceMatrix.array.length).toBe(16 * 16);
    expect(mesh.instanceColor!.count).toBe(16);
    const kept = new Matrix4();
    mesh.getMatrixAt(3, kept);
    expect(kept.elements.slice(12, 15)).toEqual([7, 8, 9]);
    expect(Array.from(mesh.instanceColor!.array.slice(6, 9))).toEqual([0.25, 0.5, 0.75]);
    // The GPU copies of the old, smaller buffers are let go.
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(mesh.instanceMatrix.version).toBeGreaterThan(0);
  });

  it("leaves a mesh that already holds the capacity alone", () => {
    const mesh = newMesh(16);
    const matrices = mesh.instanceMatrix;
    resizeInstancedMesh(mesh, 8);
    expect(mesh.instanceMatrix).toBe(matrices);
  });
});

describe("applyNodeGeometryUpdates when the pool grows", () => {
  const harness = (capacity: number) => {
    const pool = new NodeGpuPool(capacity);
    const mesh = newMesh(capacity);
    const state: NodeGeometryFrameState = {
      lastActiveNodeCount: 0,
      lastAppliedPositionSequence: -1,
      lastMappedSimulationGeneration: null,
      lastMesh: null,
      lastPoolGeneration: 0,
      visualStyleDirty: true,
      projectionOpacityDirty: false,
      nodeColorsDirty: false,
      nodePositionVersion: 0,
    };
    let sequence = 0;
    const frame = (nodeIds: string[]) => {
      sequence += 1;
      applyNodeGeometryUpdates({
        mesh,
        pool,
        nodes: nodeIds.map((id) => ({ id }) as NodeObject<BrainNodeAttributes>),
        batch: emptyBatch(),
        getNodeStyle: () => STYLE,
        getNodeTypeColor: () => "#ff0000",
        simulationLayout: null,
        latestRenderPositions: null,
        latestRenderSequence: sequence,
        nodeStride: 4,
        state,
        tempObject: new Object3D(),
        tempColor: new Color(),
      });
    };
    return { pool, mesh, state, frame };
  };

  it("resizes the mesh and writes every node again, the ones past the old capacity too", () => {
    const { pool, mesh, state, frame } = harness(4);
    frame(["a", "b", "c"]);
    expect(mesh.instanceMatrix.count).toBe(4);
    state.visualStyleDirty = false;

    const ids = Array.from({ length: 10 }, (_, i) => `n${i}`);
    frame(ids);

    expect(pool.generation).toBe(1);
    expect(state.lastPoolGeneration).toBe(1);
    expect(mesh.instanceMatrix.count).toBe(pool.capacity);
    expect(mesh.count).toBe(10);
    // Every node's matrix was written (scale on the diagonal), the new ones and the old ones.
    const m = new Matrix4();
    for (let slot = 0; slot < 10; slot += 1) {
      mesh.getMatrixAt(slot, m);
      expect(m.elements[0]).toBeGreaterThan(0);
    }
    expect(mesh.instanceColor!.count).toBe(pool.capacity);
    expect(pool.positionData[9 * 4 + 3]).toBe(1);
    expect(state.nodePositionVersion).toBeGreaterThan(0);
  });

  it("asks for one more frame, so what sized itself from the pool earlier in this frame corrects", () => {
    const { frame } = harness(4);
    frame(["a", "b"]);
    const request = vi.spyOn(renderQueue, "requestFrame");

    frame(["a", "b", "c", "d", "e", "f"]);
    expect(request).toHaveBeenCalledWith("node-pool-grown");

    request.mockClear();
    frame(["a", "b", "c", "d", "e", "f"]);
    expect(request).not.toHaveBeenCalledWith("node-pool-grown");
    request.mockRestore();
  });

  it("does nothing extra while the pool stays the same size", () => {
    const { mesh, frame } = harness(16);
    frame(["a", "b"]);
    const matrices = mesh.instanceMatrix;
    frame(["a", "b", "c"]);
    expect(mesh.instanceMatrix).toBe(matrices);
  });
});
