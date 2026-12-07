// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { InstancedMesh, MeshBasicMaterial, SphereGeometry } from "three";
import { describe, expect, it, vi } from "vitest";

import type { NodeGeometryApi } from "../../Coordinator/types";
import { NodeGpuPool } from "../NodeGpuPool";

const runtime = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/features/scene/graph/runtime/GraphRenderRuntime", () => ({
  useGraphRenderRuntime: () => runtime.value,
}));
vi.mock("@/features/scene/graph/runtime/GraphProjectionRuntime", () => ({
  useGraphProjectionRuntime: () => ({ projectionRef: { current: { nodes: [] } }, removalFades: undefined }),
}));

const { useNodeGeometryApi } = await import("./useNodeGeometryApi");

describe("nodeRemoved after the pool grew outside a frame", () => {
  it("never sets the mesh's count past its instance buffer", () => {
    const pool = new NodeGpuPool(4);
    const mesh = new InstancedMesh(new SphereGeometry(1), new MeshBasicMaterial(), 4);
    runtime.value = {
      nodeGpuPoolRef: { current: pool },
      nodePositionVersionRef: { current: 0 },
      latestRenderPositionsRef: { current: null },
      latestRenderSequenceRef: { current: 0 },
    };
    const { result } = renderHook(() => useNodeGeometryApi({ meshRef: { current: mesh } }));
    const api = result.current.current as NodeGeometryApi;

    // The frame loop has not resized the mesh yet: five nodes in a pool that grew past its four.
    for (const id of ["a", "b", "c", "d", "e"]) api.nodeAdded(id);
    expect(pool.capacity).toBeGreaterThan(4);
    expect(mesh.instanceMatrix.count).toBe(4);

    api.nodeRemoved("a");

    // Slot 4 is the highest in use: the mesh may not draw it until it has room.
    expect(pool.getHighWaterMark()).toBe(5);
    expect(mesh.count).toBe(4);
  });
});
