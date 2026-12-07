import type { DataTexture, Vector3Like } from "three";

import {
  createNearestFloatTexture,
  resizeNearestFloatTexture,
} from "@/features/scene/graph/view/Graph/graphTextures";

export const DEFAULT_NODE_GPU_CAPACITY = 16_384;
export const DEFAULT_NODE_GPU_TEXTURE_SIZE = 128;
/** The largest pool: a 1024 x 1024 texture, which every WebGL2 device can sample. */
export const MAX_NODE_GPU_CAPACITY = 1_048_576;
const STRIDE = 4;

const assertValidCapacity = (capacity: number) => {
  const textureSize = Math.sqrt(capacity);
  if (!Number.isInteger(textureSize)) {
    throw new Error(`NodeGpuPool capacity must be a perfect square: ${capacity}`);
  }
  if ((textureSize & (textureSize - 1)) !== 0) {
    throw new Error(
      `NodeGpuPool texture size must be a power of two: ${textureSize}`
    );
  }
  return textureSize;
};

export interface NodeGpuPoolOptions {
  /** The capacity growth stops at (a perfect-square power of two). */
  maxCapacity?: number;
}

/**
 * The slots nodes draw in: one texel per slot in a position and an emissive texture.
 *
 * The pool grows when the slots run out (`ensureCapacity`): the texture side doubles (128, 256,
 * 512 ...), every array is copied into a larger one, and `generation` goes up so whatever sized a
 * GPU resource from `capacity` or `textureSize` (the instanced mesh, the edge shader's size
 * uniform) rebuilds. Slots never move, and the two textures keep their identity. After a growth
 * `positionData`, `emissiveData` and the two slot maps are NEW arrays, so read them from the pool
 * each time rather than keeping them.
 */
export class NodeGpuPool {
  public capacity: number;
  public textureSize: number;
  public positionData: Float32Array;
  public emissiveData: Float32Array;
  public simulationIndexToGpuSlot: Int32Array;
  public gpuSlotToSimulationIndex: Int32Array;
  public readonly positionTexture: DataTexture;
  public readonly emissiveTexture: DataTexture;
  /** Goes up by one at every growth; a consumer that sized something from `capacity` compares it. */
  public generation = 0;

  private readonly nodeToSlot = new Map<string, number>();
  private readonly slotToNode: Array<string | null>;
  private readonly maxCapacity: number;
  /**
   * Removal fades (#75): slots whose node left the Scene but still draws while it fades. A ghost is
   * not a node of the pool: `getSlot`, `getNodeIdAtSlot`, `readPosition` and the counts never see
   * it, so nothing picks, labels, frames or counts it. Its slot stays taken (drawn, not reused)
   * until `releaseGhost`.
   */
  private readonly ghostToSlot = new Map<string, number>();
  private ghostSlots: Uint8Array;
  /** The opacity each ghost slot showed when its node left, which its fade scales down. */
  private ghostBaseOpacity: Float32Array;
  private readonly freeSlots: number[] = [];
  private highWaterMark = 0;
  private overflowWarned = false;

  constructor(capacity = DEFAULT_NODE_GPU_CAPACITY, options: NodeGpuPoolOptions = {}) {
    this.maxCapacity = Math.max(capacity, options.maxCapacity ?? MAX_NODE_GPU_CAPACITY);
    this.capacity = capacity;
    this.textureSize = assertValidCapacity(capacity);
    this.positionData = new Float32Array(capacity * STRIDE);
    this.emissiveData = new Float32Array(capacity * STRIDE);
    this.simulationIndexToGpuSlot = new Int32Array(capacity);
    this.gpuSlotToSimulationIndex = new Int32Array(capacity);
    this.simulationIndexToGpuSlot.fill(-1);
    this.gpuSlotToSimulationIndex.fill(-1);
    this.positionTexture = createNearestFloatTexture(this.positionData, this.textureSize);
    this.emissiveTexture = createNearestFloatTexture(this.emissiveData, this.textureSize);
    this.slotToNode = Array.from({ length: capacity }, () => null);
    this.ghostSlots = new Uint8Array(capacity);
    this.ghostBaseOpacity = new Float32Array(capacity);
  }

  public allocate(nodeId: string): number | undefined {
    const existing = this.nodeToSlot.get(nodeId);
    if (existing !== undefined) {
      return existing;
    }

    // Back while its ghost fades: it takes its slot back, so it shows at once where it was.
    const ghostSlot = this.ghostToSlot.get(nodeId);
    if (ghostSlot !== undefined) {
      this.ghostToSlot.delete(nodeId);
      this.ghostSlots[ghostSlot] = 0;
      this.positionData[ghostSlot * STRIDE + 3] = this.ghostBaseOpacity[ghostSlot];
      this.nodeToSlot.set(nodeId, ghostSlot);
      this.slotToNode[ghostSlot] = nodeId;
      return ghostSlot;
    }

    let slot = this.freeSlots.pop() ?? this.highWaterMark;
    if (slot >= this.capacity && this.ghostToSlot.size > 0) {
      // A fading ghost never costs a live node its slot: the oldest one goes now.
      const oldest = this.ghostToSlot.keys().next().value as string;
      this.releaseGhost(oldest);
      slot = this.freeSlots.pop() ?? this.highWaterMark;
    }
    if (slot >= this.capacity) {
      // Out of slots, and no ghost to take: the pool grows.
      this.ensureCapacity(slot + 1);
    }
    if (slot >= this.capacity) {
      if (!this.overflowWarned) {
        this.overflowWarned = true;
        console.warn("[NodeGpuPool] capacity exceeded", {
          capacity: this.capacity,
          nodeId,
        });
      }
      return undefined;
    }

    this.nodeToSlot.set(nodeId, slot);
    this.slotToNode[slot] = nodeId;
    this.highWaterMark = Math.max(this.highWaterMark, slot + 1);
    return slot;
  }

  /**
   * Grows the pool, a texture size at a time, until it holds `count` slots (up to the maximum).
   * Returns whether it holds them. Growing is rare; it copies every array once.
   */
  public ensureCapacity(count: number): boolean {
    if (count <= this.capacity) return true;
    let size = this.textureSize;
    while (size * size < count && size * size < this.maxCapacity) size *= 2;
    if (size === this.textureSize) return false;
    this.grow(size);
    return count <= this.capacity;
  }

  public release(nodeId: string): void {
    const slot = this.nodeToSlot.get(nodeId);
    if (slot === undefined) return;

    this.nodeToSlot.delete(nodeId);
    this.slotToNode[slot] = null;
    this.freeSlots.push(slot);
    this.gpuSlotToSimulationIndex[slot] = -1;
    this.clearSlot(slot);
    this.recomputeHighWaterMark();
  }

  /**
   * Keeps `nodeId`'s slot drawn as a fading ghost (#75): it leaves the pool's nodes, but its last
   * position and look stay in the textures until {@link releaseGhost}.
   */
  public retire(nodeId: string): void {
    const slot = this.nodeToSlot.get(nodeId);
    if (slot === undefined) return;

    this.nodeToSlot.delete(nodeId);
    this.slotToNode[slot] = null;
    this.gpuSlotToSimulationIndex[slot] = -1;
    this.ghostToSlot.set(nodeId, slot);
    this.ghostSlots[slot] = 1;
    this.ghostBaseOpacity[slot] = this.positionData[slot * STRIDE + 3];
  }

  /** Lets a ghost's slot go: cleared and free for the next node. */
  public releaseGhost(nodeId: string): void {
    const slot = this.ghostToSlot.get(nodeId);
    if (slot === undefined) return;

    this.ghostToSlot.delete(nodeId);
    this.ghostSlots[slot] = 0;
    this.freeSlots.push(slot);
    this.clearSlot(slot);
    this.recomputeHighWaterMark();
  }

  /** Draws a ghost at `share` of the opacity it showed when its node left. */
  public fadeGhost(nodeId: string, share: number): void {
    const slot = this.ghostToSlot.get(nodeId);
    if (slot === undefined) return;
    this.positionData[slot * STRIDE + 3] = this.ghostBaseOpacity[slot] * share;
  }

  /**
   * Matches the pool's nodes to `nodeIds`. A node that left is released, or kept as a fading ghost
   * while `isFading` says so (#75); a ghost whose fade is over is released; a node back while its
   * ghost fades takes its slot back.
   *
   * Returns whether the pool's nodes changed (which node draws in which slot). Letting a ghost go
   * is no such change: no node moves, so what follows the nodes' slots (the edge buffers,
   * territories) has nothing to rebuild. It only clears the slot, and marks the textures itself.
   */
  public reconcile(nodeIds: Iterable<string>, isFading?: (nodeId: string) => boolean): boolean {
    const nextIds = new Set(nodeIds);
    let changed = false;

    // One growth for the whole batch, not one per node that finds the pool full.
    this.ensureCapacity(nextIds.size);

    for (const nodeId of Array.from(this.nodeToSlot.keys())) {
      if (!nextIds.has(nodeId)) {
        if (isFading?.(nodeId)) this.retire(nodeId);
        else this.release(nodeId);
        changed = true;
      }
    }

    if (this.ghostToSlot.size > 0) {
      let released = false;
      // Deleting the entry being visited is safe in a Map iteration.
      for (const nodeId of this.ghostToSlot.keys()) {
        if (nextIds.has(nodeId) || isFading?.(nodeId)) continue;
        this.releaseGhost(nodeId);
        released = true;
      }
      if (released) {
        this.positionTexture.needsUpdate = true;
        this.emissiveTexture.needsUpdate = true;
      }
    }

    for (const nodeId of nextIds) {
      if (this.nodeToSlot.has(nodeId)) continue;
      const slot = this.allocate(nodeId);
      changed = changed || slot !== undefined;
    }

    return changed;
  }

  public getSlot(nodeId: string): number | undefined {
    return this.nodeToSlot.get(nodeId);
  }

  public hasNode(nodeId: string): boolean {
    return this.nodeToSlot.has(nodeId);
  }

  public getGhostSlot(nodeId: string): number | undefined {
    return this.ghostToSlot.get(nodeId);
  }

  /** The slot `nodeId` draws in, a node's or a fading ghost's: what a fading link's ends read. */
  public getDrawnSlot(nodeId: string): number | undefined {
    return this.nodeToSlot.get(nodeId) ?? this.ghostToSlot.get(nodeId);
  }

  public getGhostCount(): number {
    return this.ghostToSlot.size;
  }

  public getNodeIdAtSlot(slot: number): string | null {
    return this.slotToNode[slot] ?? null;
  }

  public getHighWaterMark(): number {
    return this.highWaterMark;
  }

  public getPositionTexture(): DataTexture {
    return this.positionTexture;
  }

  public getEmissiveTexture(): DataTexture {
    return this.emissiveTexture;
  }

  public getTextureSize(): number {
    return this.textureSize;
  }

  public readPosition(nodeId: string): Vector3Like | null {
    const slot = this.getSlot(nodeId);
    if (slot === undefined) return null;
    const offset = slot * STRIDE;
    return {
      x: this.positionData[offset],
      y: this.positionData[offset + 1],
      z: this.positionData[offset + 2],
    };
  }

  public getActiveNodeCount(): number {
    return this.nodeToSlot.size;
  }

  public rebuildSimulationSlotMapping(
    nodeIds: string[],
    nodeIndexById: Map<string, number>
  ): void {
    this.simulationIndexToGpuSlot.fill(-1);
    this.gpuSlotToSimulationIndex.fill(-1);

    for (const nodeId of nodeIds) {
      const simulationIndex = nodeIndexById.get(nodeId);
      const gpuSlot = this.getSlot(nodeId);
      if (
        simulationIndex === undefined ||
        gpuSlot === undefined ||
        simulationIndex < 0 ||
        simulationIndex >= this.simulationIndexToGpuSlot.length ||
        gpuSlot < 0 ||
        gpuSlot >= this.gpuSlotToSimulationIndex.length
      ) {
        continue;
      }
      this.simulationIndexToGpuSlot[simulationIndex] = gpuSlot;
      this.gpuSlotToSimulationIndex[gpuSlot] = simulationIndex;
    }
  }

  public clear(): void {
    this.nodeToSlot.clear();
    this.slotToNode.fill(null);
    this.ghostToSlot.clear();
    this.ghostSlots.fill(0);
    this.freeSlots.length = 0;
    this.highWaterMark = 0;
    this.simulationIndexToGpuSlot.fill(-1);
    this.gpuSlotToSimulationIndex.fill(-1);
    this.positionData.fill(0);
    this.emissiveData.fill(0);
    this.positionTexture.needsUpdate = true;
    this.emissiveTexture.needsUpdate = true;
  }

  public dispose(): void {
    this.positionTexture.dispose();
    this.emissiveTexture.dispose();
  }

  private grow(textureSize: number) {
    const capacity = textureSize * textureSize;
    const positionData = new Float32Array(capacity * STRIDE);
    positionData.set(this.positionData);
    const emissiveData = new Float32Array(capacity * STRIDE);
    emissiveData.set(this.emissiveData);
    const simulationIndexToGpuSlot = new Int32Array(capacity).fill(-1);
    simulationIndexToGpuSlot.set(this.simulationIndexToGpuSlot);
    const gpuSlotToSimulationIndex = new Int32Array(capacity).fill(-1);
    gpuSlotToSimulationIndex.set(this.gpuSlotToSimulationIndex);
    const ghostSlots = new Uint8Array(capacity);
    ghostSlots.set(this.ghostSlots);
    const ghostBaseOpacity = new Float32Array(capacity);
    ghostBaseOpacity.set(this.ghostBaseOpacity);
    for (let slot = this.capacity; slot < capacity; slot += 1) this.slotToNode.push(null);

    this.capacity = capacity;
    this.textureSize = textureSize;
    this.positionData = positionData;
    this.emissiveData = emissiveData;
    this.simulationIndexToGpuSlot = simulationIndexToGpuSlot;
    this.gpuSlotToSimulationIndex = gpuSlotToSimulationIndex;
    this.ghostSlots = ghostSlots;
    this.ghostBaseOpacity = ghostBaseOpacity;
    resizeNearestFloatTexture(this.positionTexture, positionData, textureSize);
    resizeNearestFloatTexture(this.emissiveTexture, emissiveData, textureSize);
    this.generation += 1;
  }

  private clearSlot(slot: number) {
    const offset = slot * STRIDE;
    this.positionData[offset] = 0;
    this.positionData[offset + 1] = 0;
    this.positionData[offset + 2] = 0;
    this.positionData[offset + 3] = 0;
    this.emissiveData[offset] = 0;
    this.emissiveData[offset + 1] = 0;
    this.emissiveData[offset + 2] = 0;
    this.emissiveData[offset + 3] = 0;
  }

  private recomputeHighWaterMark() {
    while (
      this.highWaterMark > 0 &&
      this.slotToNode[this.highWaterMark - 1] === null &&
      this.ghostSlots[this.highWaterMark - 1] === 0
    ) {
      this.highWaterMark -= 1;
    }
  }
}
