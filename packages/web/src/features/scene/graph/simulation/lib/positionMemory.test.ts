import { describe, expect, it } from "vitest";

import {
  createPositionMemory,
  POSITION_MEMORY_CAPACITY,
} from "@/features/scene/graph/simulation/lib/positionMemory";

const at = (x: number) => ({ x, y: x + 1, z: x + 2 });

describe("createPositionMemory (#75)", () => {
  it("recalls what it was told, and nothing it wasn't", () => {
    const memory = createPositionMemory(4);
    memory.remember("a", { x: 1, y: 2, z: 3 });
    expect(memory.recall("a")).toEqual({ x: 1, y: 2, z: 3 });
    expect(memory.recall("b")).toBeUndefined();
  });

  it("stores a copy, so a caller reusing its object cannot move a remembered node", () => {
    const memory = createPositionMemory(4);
    const scratch = { x: 1, y: 2, z: 3 };
    memory.remember("a", scratch);
    scratch.x = 99;
    expect(memory.recall("a")).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("never holds more than its cap", () => {
    const memory = createPositionMemory(3);
    for (let i = 0; i < 10; i += 1) memory.remember(`n${i}`, at(i));
    expect(memory.size).toBe(3);
  });

  it("evicts the least recently used entry first", () => {
    const memory = createPositionMemory(3);
    memory.remember("a", at(1));
    memory.remember("b", at(2));
    memory.remember("c", at(3));
    memory.remember("d", at(4));
    expect(memory.recall("a")).toBeUndefined();
    expect(memory.recall("b")).toEqual(at(2));
    expect(memory.recall("c")).toEqual(at(3));
    expect(memory.recall("d")).toEqual(at(4));
  });

  it("a recall bumps the entry, so the next eviction takes the one after it", () => {
    const memory = createPositionMemory(3);
    memory.remember("a", at(1));
    memory.remember("b", at(2));
    memory.remember("c", at(3));
    expect(memory.recall("a")).toEqual(at(1));
    memory.remember("d", at(4));
    expect(memory.recall("b")).toBeUndefined();
    expect(memory.recall("a")).toEqual(at(1));
  });

  it("remembering a known node again replaces its spot and makes it the newest", () => {
    const memory = createPositionMemory(3);
    memory.remember("a", at(1));
    memory.remember("b", at(2));
    memory.remember("c", at(3));
    memory.remember("a", at(10));
    memory.remember("d", at(4));
    expect(memory.size).toBe(3);
    expect(memory.recall("a")).toEqual(at(10));
    expect(memory.recall("b")).toBeUndefined();
  });

  it("ignores a position that is not finite, keeping any earlier good one", () => {
    const memory = createPositionMemory(3);
    memory.remember("a", at(1));
    memory.remember("a", { x: Number.NaN, y: 0, z: 0 });
    memory.remember("b", { x: 0, y: Number.POSITIVE_INFINITY, z: 0 });
    expect(memory.recall("a")).toEqual(at(1));
    expect(memory.recall("b")).toBeUndefined();
    expect(memory.size).toBe(1);
  });

  it("forgets one node, or everything", () => {
    const memory = createPositionMemory(3);
    memory.remember("a", at(1));
    memory.remember("b", at(2));
    memory.forget("a");
    expect(memory.recall("a")).toBeUndefined();
    expect(memory.recall("b")).toEqual(at(2));
    memory.clear();
    expect(memory.size).toBe(0);
    expect(memory.recall("b")).toBeUndefined();
  });

  it("defaults to a cap above the largest Scene the renderer is profiled at (16k nodes)", () => {
    expect(createPositionMemory().capacity).toBe(POSITION_MEMORY_CAPACITY);
    expect(POSITION_MEMORY_CAPACITY).toBeGreaterThanOrEqual(16_000);
  });

  it("rejects a cap that could hold nothing", () => {
    expect(() => createPositionMemory(0)).toThrow();
  });
});
