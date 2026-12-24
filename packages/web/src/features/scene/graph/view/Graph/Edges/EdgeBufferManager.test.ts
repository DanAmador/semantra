import { describe, expect, it, vi } from "vitest";

import { EDGE_CAPACITY_STEP, EdgeBufferManager, edgeCapacityFor, grownEdgeCapacity } from "./EdgeBufferManager";

const link = (index: number) => ({ id: `e${index}`, source: `a${index}`, target: `b${index}` });

describe("EdgeBufferManager at capacity", () => {
  it("says so once, not once per edge it could not place (a 17k-edge import retried 7k edges a frame)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onOverflow = vi.fn();
    const manager = new EdgeBufferManager(2, onOverflow);

    expect(manager.allocate(link(0))).not.toBeNull();
    expect(manager.allocate(link(1))).not.toBeNull();
    for (let index = 2; index < 50; index += 1) expect(manager.allocate(link(index))).toBeNull();

    expect(onOverflow).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("edgeCapacityFor", () => {
  it("keeps the first step for small scenes", () => {
    expect(edgeCapacityFor(0)).toBe(EDGE_CAPACITY_STEP);
    expect(edgeCapacityFor(EDGE_CAPACITY_STEP)).toBe(EDGE_CAPACITY_STEP);
  });

  it("doubles until every link fits", () => {
    expect(edgeCapacityFor(17_058)).toBe(EDGE_CAPACITY_STEP * 2);
    expect(edgeCapacityFor(EDGE_CAPACITY_STEP * 3)).toBe(EDGE_CAPACITY_STEP * 4);
  });
});

describe("grownEdgeCapacity", () => {
  it("gives rebuilds that find the same buffer full one answer (5,000 notes ended at 1.28M slots for 42.6k links)", () => {
    let pending = 4;
    const manager = new EdgeBufferManager(4, (full) => {
      pending = grownEdgeCapacity(pending, full, 42_584);
    });
    for (let rebuild = 0; rebuild < 7; rebuild += 1) {
      manager.clear();
      for (let index = 0; index < 6; index += 1) manager.allocate(link(index));
    }
    expect(pending).toBe(EDGE_CAPACITY_STEP * 8);
  });

  it("still grows a full buffer when the Scene's list lags behind the links", () => {
    expect(grownEdgeCapacity(40_000, 40_000, 100)).toBe(80_000);
  });

  it("never gives up room already asked for", () => {
    expect(grownEdgeCapacity(80_000, 10_000, 100)).toBe(80_000);
  });
});
