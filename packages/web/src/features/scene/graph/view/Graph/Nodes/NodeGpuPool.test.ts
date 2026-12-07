import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_NODE_GPU_CAPACITY,
  DEFAULT_NODE_GPU_TEXTURE_SIZE,
  NodeGpuPool,
} from "./NodeGpuPool";

describe("NodeGpuPool", () => {
  it("allocates stable slots for existing node ids", () => {
    const pool = new NodeGpuPool(16);

    expect(pool.allocate("a")).toBe(0);
    expect(pool.allocate("b")).toBe(1);
    expect(pool.allocate("a")).toBe(0);
    expect(pool.getSlot("b")).toBe(1);
  });

  it("reuses released slots and clears released texture data", () => {
    const pool = new NodeGpuPool(16);
    const slot = pool.allocate("a");
    expect(slot).toBe(0);

    pool.positionData[3] = 1;
    pool.emissiveData[0] = 0.75;
    pool.release("a");

    expect(pool.positionData.slice(0, 4)).toEqual(new Float32Array(4));
    expect(pool.emissiveData.slice(0, 4)).toEqual(new Float32Array(4));
    expect(pool.allocate("b")).toBe(0);
  });

  it("tracks high-water mark while preserving sparse slots", () => {
    const pool = new NodeGpuPool(16);

    pool.allocate("a");
    pool.allocate("b");
    pool.allocate("c");
    pool.release("b");

    expect(pool.getHighWaterMark()).toBe(3);
    expect(pool.getNodeIdAtSlot(1)).toBeNull();

    pool.release("c");
    expect(pool.getHighWaterMark()).toBe(1);
  });

  it("reconciles active node ids", () => {
    const pool = new NodeGpuPool(16);

    pool.reconcile(["a", "b", "c"]);
    const slotA = pool.getSlot("a");
    const slotC = pool.getSlot("c");

    pool.reconcile(["a", "c", "d"]);

    expect(pool.getSlot("a")).toBe(slotA);
    expect(pool.getSlot("b")).toBeUndefined();
    expect(pool.getSlot("c")).toBe(slotC);
    expect(pool.getSlot("d")).toBeDefined();
  });

  it("grows to the next texture size when the slots run out, keeping every slot's data", () => {
    const pool = new NodeGpuPool(4);
    const positionTexture = pool.positionTexture;
    const emissiveTexture = pool.emissiveTexture;
    for (const id of ["a", "b", "c", "d"]) pool.allocate(id);
    pool.positionData.set([1, 2, 3, 0.5], 2 * 4);
    pool.emissiveData.set([0.75, 0, 0, 0], 2 * 4);
    pool.rebuildSimulationSlotMapping(["a", "b", "c", "d"], new Map([["a", 0], ["b", 1], ["c", 2], ["d", 3]]));
    const uploads = pool.positionTexture.version;

    expect(pool.generation).toBe(0);
    expect(pool.allocate("e")).toBe(4);

    expect(pool.generation).toBe(1);
    expect(pool.textureSize).toBe(4);
    expect(pool.capacity).toBe(16);
    expect(pool.positionData.length).toBe(16 * 4);
    expect(pool.emissiveData.length).toBe(16 * 4);
    expect(pool.simulationIndexToGpuSlot.length).toBe(16);
    expect(pool.gpuSlotToSimulationIndex.length).toBe(16);
    // The textures keep their identity (consumers hold them), resized and marked for upload.
    expect(pool.positionTexture).toBe(positionTexture);
    expect(pool.emissiveTexture).toBe(emissiveTexture);
    expect(pool.positionTexture.image.width).toBe(4);
    expect(pool.positionTexture.image.data).toBe(pool.positionData);
    expect(pool.emissiveTexture.image.data).toBe(pool.emissiveData);
    expect(pool.positionTexture.version).toBeGreaterThan(uploads);
    // Everything that was there still is.
    expect(Array.from(pool.positionData.slice(8, 12))).toEqual([1, 2, 3, 0.5]);
    expect(pool.emissiveData[8]).toBe(0.75);
    expect(pool.getSlot("c")).toBe(2);
    expect(pool.getNodeIdAtSlot(2)).toBe("c");
    expect(pool.getNodeIdAtSlot(4)).toBe("e");
    expect(pool.gpuSlotToSimulationIndex[2]).toBe(2);
    expect(pool.simulationIndexToGpuSlot[3]).toBe(3);
    expect(pool.simulationIndexToGpuSlot[10]).toBe(-1);
    expect(pool.gpuSlotToSimulationIndex[10]).toBe(-1);
    expect(pool.getHighWaterMark()).toBe(5);
  });

  it("keeps a fading ghost drawn where it was across a growth", () => {
    const pool = new NodeGpuPool(4);
    pool.reconcile(["a", "b", "c", "d"]);
    pool.positionData.set([1, 2, 3, 0.8], 1 * 4);
    pool.retire("b");
    pool.fadeGhost("b", 0.5);

    pool.allocate("e"); // b is the only ghost: its slot is reused, the pool does not grow
    pool.retire("c");
    pool.allocate("f"); // and c's ghost likewise
    expect(pool.generation).toBe(0);
    pool.retire("d");
    pool.reconcile(["a", "e", "f", "g", "h", "i"], (id) => id === "d");

    expect(pool.generation).toBe(1);
    expect(pool.getGhostSlot("d")).toBe(3);
    expect(pool.getDrawnSlot("d")).toBe(3);
    expect(pool.getGhostCount()).toBe(1);
    pool.releaseGhost("d");
    expect(pool.getGhostCount()).toBe(0);
  });

  it("does not grow while a fading ghost's slot can be reused", () => {
    const pool = new NodeGpuPool(4);
    pool.reconcile(["a", "b", "c", "d"]);
    pool.retire("a");

    expect(pool.allocate("e")).toBe(0);

    expect(pool.generation).toBe(0);
    expect(pool.capacity).toBe(4);
  });

  it("does not grow while released slots can be reused", () => {
    const pool = new NodeGpuPool(4);
    pool.reconcile(["a", "b", "c", "d"]);
    pool.release("b");

    expect(pool.allocate("e")).toBe(1);
    expect(pool.generation).toBe(0);
  });

  it("gives all 20,000 nodes a slot from the default pool", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = new NodeGpuPool();
    const ids = Array.from({ length: 20_000 }, (_, i) => `n${i}`);

    expect(pool.reconcile(ids)).toBe(true);

    expect(pool.getActiveNodeCount()).toBe(20_000);
    expect(new Set(ids.map((id) => pool.getSlot(id))).size).toBe(20_000);
    expect(pool.capacity).toBeGreaterThanOrEqual(20_000);
    expect(pool.textureSize).toBe(256);
    expect(pool.positionData.length).toBe(pool.capacity * 4);
    // One growth for the whole batch, not one per node.
    expect(pool.generation).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("grows a texture size at a time: 128, 256, 512", () => {
    const pool = new NodeGpuPool();
    pool.ensureCapacity(DEFAULT_NODE_GPU_CAPACITY + 1);
    expect(pool.textureSize).toBe(256);
    pool.ensureCapacity(256 * 256 + 1);
    expect(pool.textureSize).toBe(512);
    expect(pool.generation).toBe(2);
    pool.ensureCapacity(100);
    expect(pool.generation).toBe(2);
  });

  it("still fails visibly past the largest texture the pool allows", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = new NodeGpuPool(4, { maxCapacity: 16 });
    for (let i = 0; i < 16; i += 1) pool.allocate(`n${i}`);
    expect(pool.capacity).toBe(16);

    expect(pool.allocate("overflow")).toBeUndefined();
    expect(pool.capacity).toBe(16);
    expect(warn).toHaveBeenCalledWith("[NodeGpuPool] capacity exceeded", {
      capacity: 16,
      nodeId: "overflow",
    });
    warn.mockRestore();
  });

  it("uses the fixed default capacity and texture size", () => {
    const pool = new NodeGpuPool();

    expect(pool.capacity).toBe(DEFAULT_NODE_GPU_CAPACITY);
    expect(pool.textureSize).toBe(DEFAULT_NODE_GPU_TEXTURE_SIZE);
    expect(pool.positionData.length).toBe(DEFAULT_NODE_GPU_CAPACITY * 4);
    expect(pool.positionTexture.image.width).toBe(DEFAULT_NODE_GPU_TEXTURE_SIZE);
    expect(pool.positionTexture.image.height).toBe(DEFAULT_NODE_GPU_TEXTURE_SIZE);
  });

  it("exposes pool-owned data and textures through helper methods", () => {
    const pool = new NodeGpuPool(16);

    expect(pool.getPositionTexture()).toBe(pool.positionTexture);
    expect(pool.getEmissiveTexture()).toBe(pool.emissiveTexture);
    expect(pool.getTextureSize()).toBe(4);
  });

  it("reads node positions by node id", () => {
    const pool = new NodeGpuPool(16);
    const slot = pool.allocate("a");
    expect(slot).toBe(0);
    pool.positionData[0] = 1;
    pool.positionData[1] = 2;
    pool.positionData[2] = 3;

    expect(pool.readPosition("a")).toEqual({ x: 1, y: 2, z: 3 });
    expect(pool.readPosition("missing")).toBeNull();
  });

  it("rebuilds numeric simulation-to-gpu slot mappings", () => {
    const pool = new NodeGpuPool(16);
    pool.reconcile(["a", "b", "c"]);
    const slotA = pool.getSlot("a");
    const slotC = pool.getSlot("c");

    pool.rebuildSimulationSlotMapping(
      ["c", "a", "missing"],
      new Map([
        ["c", 0],
        ["a", 1],
        ["missing", 2],
      ])
    );

    expect(pool.simulationIndexToGpuSlot[0]).toBe(slotC);
    expect(pool.simulationIndexToGpuSlot[1]).toBe(slotA);
    expect(pool.simulationIndexToGpuSlot[2]).toBe(-1);
    expect(pool.gpuSlotToSimulationIndex[slotC!]).toBe(0);
    expect(pool.gpuSlotToSimulationIndex[slotA!]).toBe(1);
  });

  it("clears numeric mappings for released and cleared slots", () => {
    const pool = new NodeGpuPool(16);
    pool.reconcile(["a", "b"]);
    const slotB = pool.getSlot("b");

    pool.rebuildSimulationSlotMapping(
      ["a", "b"],
      new Map([
        ["a", 0],
        ["b", 1],
      ])
    );
    pool.release("b");

    expect(pool.gpuSlotToSimulationIndex[slotB!]).toBe(-1);

    pool.clear();

    expect(pool.simulationIndexToGpuSlot[0]).toBe(-1);
    expect(pool.gpuSlotToSimulationIndex[0]).toBe(-1);
  });
});

describe("NodeGpuPool removal ghosts (#75)", () => {
  /** A pool of a, b, c with b drawn at (1, 2, 3), fully opaque. */
  const poolWithB = (capacity = 16) => {
    const pool = new NodeGpuPool(capacity);
    pool.reconcile(["a", "b", "c"]);
    const slot = pool.getSlot("b")!;
    pool.positionData.set([1, 2, 3, 1], slot * 4);
    return { pool, slot };
  };

  it("keeps a retired node's slot drawn, but it is no node of the pool any more", () => {
    const { pool, slot } = poolWithB();
    pool.gpuSlotToSimulationIndex[slot] = 1;

    pool.retire("b");

    // Not found by anything that reads the Scene's nodes: slot lookups, picking, positions, counts.
    expect(pool.getSlot("b")).toBeUndefined();
    expect(pool.hasNode("b")).toBe(false);
    expect(pool.getNodeIdAtSlot(slot)).toBeNull();
    expect(pool.readPosition("b")).toBeNull();
    expect(pool.getActiveNodeCount()).toBe(2);
    expect(pool.gpuSlotToSimulationIndex[slot]).toBe(-1);
    // Still drawn where it was: its slot is kept, not reused, and its data stays.
    expect(pool.getGhostSlot("b")).toBe(slot);
    expect(pool.getDrawnSlot("b")).toBe(slot);
    expect(pool.getGhostCount()).toBe(1);
    expect(pool.getHighWaterMark()).toBe(3);
    expect(Array.from(pool.positionData.slice(slot * 4, slot * 4 + 4))).toEqual([1, 2, 3, 1]);
    expect(pool.allocate("d")).not.toBe(slot);
  });

  it("fades a ghost from the opacity it showed when it left", () => {
    const { pool, slot } = poolWithB();
    pool.positionData[slot * 4 + 3] = 0.8;
    pool.retire("b");

    pool.fadeGhost("b", 0.5);
    expect(pool.positionData[slot * 4 + 3]).toBeCloseTo(0.4);
    pool.fadeGhost("b", 0.25);
    expect(pool.positionData[slot * 4 + 3]).toBeCloseTo(0.2);
    // A node that is not a ghost is left alone.
    pool.fadeGhost("a", 0);
    expect(pool.positionData[pool.getSlot("a")! * 4 + 3]).toBe(0);
  });

  it("hands a node back its ghost's slot, look and spot when it returns mid-fade", () => {
    const { pool, slot } = poolWithB();
    pool.retire("b");
    pool.fadeGhost("b", 0.3);

    expect(pool.allocate("b")).toBe(slot);

    expect(pool.getSlot("b")).toBe(slot);
    expect(pool.getNodeIdAtSlot(slot)).toBe("b");
    expect(pool.getGhostSlot("b")).toBeUndefined();
    expect(pool.getGhostCount()).toBe(0);
    expect(Array.from(pool.positionData.slice(slot * 4, slot * 4 + 4))).toEqual([1, 2, 3, 1]);
  });

  it("frees and clears a ghost's slot when it is let go", () => {
    const { pool } = poolWithB();
    pool.retire("c");
    pool.retire("b");

    pool.releaseGhost("c");
    // b's ghost still draws in slot 1, so the mark stops above it.
    expect(pool.getHighWaterMark()).toBe(2);
    pool.releaseGhost("b");

    expect(pool.getGhostCount()).toBe(0);
    expect(pool.getHighWaterMark()).toBe(1);
    expect(Array.from(pool.positionData.slice(4, 12))).toEqual(new Array(8).fill(0));
  });

  it("reconciles a node that left into a ghost while it fades, then lets it go", () => {
    const { pool, slot } = poolWithB();
    let fading = true;
    const isFading = (nodeId: string) => fading && nodeId === "b";

    expect(pool.reconcile(["a", "c"], isFading)).toBe(true);
    expect(pool.getGhostSlot("b")).toBe(slot);

    // Nothing changes while it fades.
    expect(pool.reconcile(["a", "c"], isFading)).toBe(false);

    // Its time is up: the slot is cleared and the textures marked, but no node changed slot,
    // so nothing that follows the nodes' slots (the edge buffers, territories) rebuilds.
    fading = false;
    const uploads = [pool.positionTexture.version, pool.emissiveTexture.version];
    expect(pool.reconcile(["a", "c"], isFading)).toBe(false);
    expect(pool.getGhostCount()).toBe(0);
    expect(pool.getDrawnSlot("b")).toBeUndefined();
    expect([pool.positionTexture.version, pool.emissiveTexture.version]).toEqual([uploads[0] + 1, uploads[1] + 1]);
  });

  it("releases a node that left at once when it does not fade, as before", () => {
    const { pool } = poolWithB();
    pool.reconcile(["a", "c"], () => false);
    expect(pool.getGhostCount()).toBe(0);
    expect(pool.getDrawnSlot("b")).toBeUndefined();
  });

  it("brings a ghost back through reconcile when its node is in the Scene again", () => {
    const { pool, slot } = poolWithB();
    pool.reconcile(["a", "c"], () => true);

    expect(pool.reconcile(["a", "b", "c"], () => true)).toBe(true);
    expect(pool.getSlot("b")).toBe(slot);
    expect(pool.getGhostCount()).toBe(0);
  });

  it("never lets a ghost cost a live node its slot: the oldest goes when the pool is full", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = new NodeGpuPool(4);
    pool.reconcile(["a", "b", "c", "d"]);
    pool.retire("a");
    pool.retire("b");

    const slot = pool.allocate("e");

    expect(slot).toBe(0);
    expect(pool.getGhostSlot("a")).toBeUndefined();
    expect(pool.getGhostSlot("b")).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("clears ghosts with everything else", () => {
    const { pool } = poolWithB();
    pool.retire("b");
    pool.clear();
    expect(pool.getGhostCount()).toBe(0);
    expect(pool.getHighWaterMark()).toBe(0);
  });
});
