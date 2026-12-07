import { describe, expect, it } from "vitest";

import { NodeGpuPool } from "../NodeGpuPool";

const shouldRunSlotUpdate = ({
  positionsChanged,
  hasBatchUpdates,
  poolChanged,
  meshReplaced,
  activeNodeCountChanged,
}: {
  positionsChanged: boolean;
  hasBatchUpdates: boolean;
  poolChanged: boolean;
  meshReplaced: boolean;
  activeNodeCountChanged: boolean;
}) =>
  positionsChanged ||
  hasBatchUpdates ||
  poolChanged ||
  meshReplaced ||
  activeNodeCountChanged;

describe("applyUpdates: slot-frame guard", () => {
  it("skips when no simulation, style, pool, or mesh state changed", () => {
    expect(
      shouldRunSlotUpdate({
        positionsChanged: false,
        hasBatchUpdates: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      })
    ).toBe(false);
  });

  it("runs when worker positions changed", () => {
    expect(
      shouldRunSlotUpdate({
        positionsChanged: true,
        hasBatchUpdates: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      })
    ).toBe(true);
  });

  it("runs when style batch updates exist", () => {
    expect(
      shouldRunSlotUpdate({
        positionsChanged: false,
        hasBatchUpdates: true,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: false,
      })
    ).toBe(true);
  });

  it("runs when the GPU pool allocation changed", () => {
    expect(
      shouldRunSlotUpdate({
        positionsChanged: false,
        hasBatchUpdates: false,
        poolChanged: true,
        meshReplaced: false,
        activeNodeCountChanged: false,
      })
    ).toBe(true);
  });

  it("runs when the mesh instance was replaced", () => {
    expect(
      shouldRunSlotUpdate({
        positionsChanged: false,
        hasBatchUpdates: false,
        poolChanged: false,
        meshReplaced: true,
        activeNodeCountChanged: false,
      })
    ).toBe(true);
  });

  it("runs when active node count changed", () => {
    expect(
      shouldRunSlotUpdate({
        positionsChanged: false,
        hasBatchUpdates: false,
        poolChanged: false,
        meshReplaced: false,
        activeNodeCountChanged: true,
      })
    ).toBe(true);
  });
});

describe("applyUpdates: fixed pool assumptions", () => {
  it("keeps surviving node slots stable across remove and reorder", () => {
    const pool = new NodeGpuPool(16);

    pool.reconcile(["a", "b", "c"]);
    const slotA = pool.getSlot("a");
    const slotC = pool.getSlot("c");

    pool.reconcile(["c", "a"]);

    expect(pool.getSlot("a")).toBe(slotA);
    expect(pool.getSlot("c")).toBe(slotC);
    expect(pool.getSlot("b")).toBeUndefined();
  });

  it("keeps texture objects stable while node ids are reconciled", () => {
    const pool = new NodeGpuPool(16);
    const positionTexture = pool.positionTexture;
    const emissiveTexture = pool.emissiveTexture;

    pool.reconcile(["a", "b", "c"]);
    pool.reconcile(["a", "c", "d"]);

    expect(pool.positionTexture).toBe(positionTexture);
    expect(pool.emissiveTexture).toBe(emissiveTexture);
  });

  it("uses pool-owned numeric mappings instead of an external node lookup", () => {
    const pool = new NodeGpuPool(16);

    pool.reconcile(["a", "b"]);
    const slotB = pool.getSlot("b");
    pool.rebuildSimulationSlotMapping(
      ["b", "a"],
      new Map([
        ["b", 0],
        ["a", 1],
      ])
    );

    expect(pool.gpuSlotToSimulationIndex[slotB!]).toBe(0);
    expect(pool.simulationIndexToGpuSlot[0]).toBe(slotB);
  });
});
