import { describe, it, expect, vi } from "vitest";

import { InstancedNodesMaterial } from "../../InstancedNodesMaterial";
import { NodeGpuPool } from "../../NodeGpuPool";
import { collectProjectionNodeIds } from "../nodeIdProjection";
import { syncInstancedNodeMaterialUniforms } from "../nodeMaterialSync";
import { resolveNodePositionReader } from "../nodePositionReader";
import { reconcileNodeSlots } from "../nodeSlotReconciliation";
import { computeNodeUpdateMask } from "../nodeUpdateMask";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import type { NodeObject } from "@/shared/types/graphData";

// Mock Three.js class because NodeGpuPool instantiates DataTexture internally
vi.mock("three", async () => {
  const actual = await vi.importActual("three");
  return {
    ...actual,
    DataTexture: class MockDataTexture {
      needsUpdate = false;
      magFilter = 0;
      minFilter = 0;
      wrapS = 0;
      wrapT = 0;
      dispose() {}
    },
  };
});

describe("Graph Render Runtime Helpers", () => {
  describe("collectProjectionNodeIds", () => {
    it("should filter out null/undefined IDs and return string representations", () => {
      const nodes = [
        { id: "node-1" },
        { id: 42 },
        { id: null },
        { id: undefined },
      ] as unknown as NodeObject<BrainNodeAttributes>[];

      const result = collectProjectionNodeIds(nodes);
      expect(result).toEqual(["node-1", "42"]);
    });
  });

  describe("reconcileNodeSlots", () => {
    it("should reconcile pool nodes and rebuild slot mappings when generation changes", () => {
      const pool = new NodeGpuPool(16);
      const nodeIds = ["n1", "n2"];
      const nodeIndexById = new Map([
        ["n1", 0],
        ["n2", 1],
      ]);
      const layout = {
        generation: 10,
        nodeIds,
        nodeIndexById,
      };

      const result = reconcileNodeSlots(pool, nodeIds, layout, 9);
      expect(result.poolChanged).toBe(true);
      expect(result.nextGeneration).toBe(10);
      expect(pool.gpuSlotToSimulationIndex[pool.getSlot("n1")!]).toBe(0);
      expect(pool.gpuSlotToSimulationIndex[pool.getSlot("n2")!]).toBe(1);
    });

    it("should clear mapping when simulation layout is null", () => {
      const pool = new NodeGpuPool(16);
      const nodeIds = ["n1"];
      const result = reconcileNodeSlots(pool, nodeIds, null, 10);
      expect(result.poolChanged).toBe(true);
      expect(result.nextGeneration).toBeNull();
    });
  });

  describe("resolveNodePositionReader", () => {
    it("should read from latestPositions if valid", () => {
      const latestPositions = new Float32Array([10, 20, 30, 1, 40, 50, 60, 1]);
      const simPositions = new Float32Array([0, 0, 0, 1]);

      const reader = resolveNodePositionReader(latestPositions, simPositions, 4);
      expect(reader.read(0)).toEqual([10, 20, 30]);
      expect(reader.read(1)).toEqual([40, 50, 60]);
    });

    it("should fallback to simulation positions if latestPositions is empty/invalid", () => {
      const latestPositions = new Float32Array(0);
      const simPositions = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1]);

      const reader = resolveNodePositionReader(latestPositions, simPositions, 4);
      expect(reader.read(0)).toEqual([1, 2, 3]);
      expect(reader.read(1)).toEqual([4, 5, 6]);
    });

    it("should return null for out of bounds reads", () => {
      const simPositions = new Float32Array([1, 2, 3, 1]);
      const reader = resolveNodePositionReader(null, simPositions, 4);
      expect(reader.read(1)).toBeNull();
      expect(reader.read(-1)).toBeNull();
    });
  });

  describe("computeNodeUpdateMask", () => {
    it("should compute correctly when positions have changed", () => {
      const batch = {
        colors: new Map(),
        opacities: new Map(),
        emissives: new Map(),
        scales: new Map(),
        labelScales: new Map(),
        needsTextureUpdate: false,
        needsMatrixUpdate: false,
        needsColorUpdate: false,
        needsLabelUpdate: false,
      };

      const mask = computeNodeUpdateMask({
        batch,
        positionsChanged: true,
        visualStyleDirty: false,
        projectionOpacityDirty: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      });

      expect(mask.needsAnyUpdate).toBe(true);
      expect(mask.needsMatrixUpdate).toBe(true);
      expect(mask.needsColorUpdate).toBe(false);
      expect(mask.needsPositionTextureUpdate).toBe(true);
      expect(mask.needsEmissiveTextureUpdate).toBe(false);
    });

    it("should trigger color update when visual style is dirty", () => {
      const batch = {
        colors: new Map(),
        opacities: new Map(),
        emissives: new Map(),
        scales: new Map(),
        labelScales: new Map(),
        needsTextureUpdate: false,
        needsMatrixUpdate: false,
        needsColorUpdate: false,
        needsLabelUpdate: false,
      };

      const mask = computeNodeUpdateMask({
        batch,
        positionsChanged: false,
        visualStyleDirty: true,
        projectionOpacityDirty: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      });

      expect(mask.needsAnyUpdate).toBe(true);
      expect(mask.needsColorUpdate).toBe(true);
      expect(mask.needsEmissiveTextureUpdate).toBe(true);
    });

    it("should rewrite only colours when only the node colours are dirty", () => {
      const batch = {
        colors: new Map(),
        opacities: new Map(),
        emissives: new Map(),
        scales: new Map(),
        labelScales: new Map(),
        needsTextureUpdate: false,
        needsMatrixUpdate: false,
        needsColorUpdate: false,
        needsLabelUpdate: false,
      };

      const mask = computeNodeUpdateMask({
        batch,
        positionsChanged: false,
        visualStyleDirty: false,
        nodeColorsDirty: true,
        projectionOpacityDirty: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      });

      expect(mask.needsAnyUpdate).toBe(true);
      expect(mask.needsColorUpdate).toBe(true);
      expect(mask.needsMatrixUpdate).toBe(false);
      expect(mask.needsEmissiveTextureUpdate).toBe(false);
      expect(mask.needsPositionTextureUpdate).toBe(false);
    });

    it("should require no updates on a fully quiescent frame", () => {
      const batch = {
        colors: new Map(),
        opacities: new Map(),
        emissives: new Map(),
        scales: new Map(),
        labelScales: new Map(),
        needsTextureUpdate: false,
        needsMatrixUpdate: false,
        needsColorUpdate: false,
        needsLabelUpdate: false,
      };

      const mask = computeNodeUpdateMask({
        batch,
        positionsChanged: false,
        visualStyleDirty: false,
        projectionOpacityDirty: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      });

      expect(mask.needsAnyUpdate).toBe(false);
      expect(mask.needsMatrixUpdate).toBe(false);
      expect(mask.needsColorUpdate).toBe(false);
      expect(mask.needsPositionTextureUpdate).toBe(false);
      expect(mask.needsEmissiveTextureUpdate).toBe(false);
    });

    it("should flag matrix + position-texture updates from a batch scale change", () => {
      const batch = {
        colors: new Map(),
        opacities: new Map<string, number>([["n1", 0.5]]),
        emissives: new Map(),
        scales: new Map<string, number>([["n1", 2]]),
        labelScales: new Map(),
        needsTextureUpdate: false,
        needsMatrixUpdate: false,
        needsColorUpdate: false,
        needsLabelUpdate: false,
      };

      const mask = computeNodeUpdateMask({
        batch,
        positionsChanged: false,
        visualStyleDirty: false,
        projectionOpacityDirty: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      });

      expect(mask.needsAnyUpdate).toBe(true);
      expect(mask.needsMatrixUpdate).toBe(true);
      expect(mask.needsPositionTextureUpdate).toBe(true);
      expect(mask.needsColorUpdate).toBe(false);
      expect(mask.needsEmissiveTextureUpdate).toBe(false);
    });

    it("should force a full rewrite when the mesh is replaced", () => {
      const batch = {
        colors: new Map(),
        opacities: new Map(),
        emissives: new Map(),
        scales: new Map(),
        labelScales: new Map(),
        needsTextureUpdate: false,
        needsMatrixUpdate: false,
        needsColorUpdate: false,
        needsLabelUpdate: false,
      };

      const mask = computeNodeUpdateMask({
        batch,
        positionsChanged: false,
        visualStyleDirty: false,
        projectionOpacityDirty: false,
        poolChanged: false,
        meshReplaced: true,
        activeNodeCountChanged: false,
      });

      expect(mask.needsAnyUpdate).toBe(true);
      expect(mask.needsMatrixUpdate).toBe(true);
      expect(mask.needsColorUpdate).toBe(true);
      expect(mask.needsPositionTextureUpdate).toBe(true);
      expect(mask.needsEmissiveTextureUpdate).toBe(true);
    });
  });

  describe("syncInstancedNodeMaterialUniforms", () => {
    it("should assign texture uniforms to InstancedNodesMaterial", () => {
      const pool = new NodeGpuPool(16);
      const mockMaterial = new InstancedNodesMaterial();
      (mockMaterial as unknown as { uniforms: Record<string, { value: unknown }> }).uniforms = {
        nodeOpacityTexture: { value: null },
        nodeOpacityTextureSize: { value: 0 },
        nodeEmissiveTexture: { value: null },
      };

      syncInstancedNodeMaterialUniforms(mockMaterial, pool);

      expect(mockMaterial.uniforms.nodeOpacityTexture.value).toBe(pool.positionTexture);
      expect(mockMaterial.uniforms.nodeOpacityTextureSize.value).toBe(pool.textureSize);
      expect(mockMaterial.uniforms.nodeEmissiveTexture.value).toBe(pool.emissiveTexture);
    });
  });
});
