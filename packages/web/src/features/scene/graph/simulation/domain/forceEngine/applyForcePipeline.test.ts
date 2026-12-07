import { describe, expect, it, vi } from "vitest";

import {
  applyForcePipeline,
  type ForceInstanceCache,
} from "./applyForcePipeline";
import type { D3Force, ForceRegistry, ForceSpec } from "./types";

const createSim = () => {
  const forces = new Map<string, D3Force | null>();
  return {
    forces,
    force: vi.fn((id: string, force: D3Force | null) => {
      forces.set(id, force);
      return null;
    }),
  };
};

const spec = (params: Record<string, unknown>): ForceSpec =>
  ({
    id: "charge",
    type: "d3/manyBody",
    enabled: true,
    params,
  }) as ForceSpec;

describe("applyForcePipeline cache", () => {
  it("reuses cached forces when params are unchanged", () => {
    const force = vi.fn() as unknown as D3Force;
    const createForce = vi.fn(() => force);
    const registry = new Map([["d3/manyBody", { createForce }]]) as ForceRegistry;
    const sim = createSim();
    const cache: ForceInstanceCache = new Map();

    applyForcePipeline(sim as never, [spec({ strength: -10 })], registry, { dimensionality: 3 }, cache);
    applyForcePipeline(sim as never, [spec({ strength: -10 })], registry, { dimensionality: 3 }, cache);

    expect(createForce).toHaveBeenCalledTimes(1);
    expect(sim.force).toHaveBeenCalledTimes(2);
  });

  it("updates mutable d3 force setters in place", () => {
    const force = vi.fn() as unknown as D3Force & { strength: ReturnType<typeof vi.fn> };
    force.strength = vi.fn();
    const createForce = vi.fn(() => force);
    const registry = new Map([["d3/manyBody", { createForce }]]) as ForceRegistry;
    const sim = createSim();
    const cache: ForceInstanceCache = new Map();

    applyForcePipeline(sim as never, [spec({ strength: -10 })], registry, { dimensionality: 3 }, cache);
    applyForcePipeline(sim as never, [spec({ strength: -20 })], registry, { dimensionality: 3 }, cache);

    expect(createForce).toHaveBeenCalledTimes(1);
    expect(force.strength).toHaveBeenCalledWith(-20);
  });

  it("disposes removed cached forces", () => {
    const dispose = vi.fn();
    const force = Object.assign(vi.fn(), { dispose }) as unknown as D3Force;
    const registry = new Map([
      ["d3/manyBody", { createForce: vi.fn(() => force) }],
    ]) as ForceRegistry;
    const sim = createSim();
    const cache: ForceInstanceCache = new Map();

    applyForcePipeline(sim as never, [spec({})], registry, { dimensionality: 3 }, cache);
    applyForcePipeline(
      sim as never,
      [{ ...spec({}), enabled: false }],
      registry,
      { dimensionality: 3 },
      cache,
    );

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(cache.has("charge")).toBe(false);
  });

  it("disposes cached forces that disappear from the next plan", () => {
    const dispose = vi.fn();
    const force = Object.assign(vi.fn(), { dispose }) as unknown as D3Force;
    const registry = new Map([
      ["d3/manyBody", { createForce: vi.fn(() => force) }],
    ]) as ForceRegistry;
    const sim = createSim();
    const cache: ForceInstanceCache = new Map();

    applyForcePipeline(sim as never, [spec({})], registry, { dimensionality: 3 }, cache);
    applyForcePipeline(sim as never, [], registry, { dimensionality: 3 }, cache);

    expect(dispose).toHaveBeenCalledTimes(1);
    expect(cache.size).toBe(0);
  });

  it("recreates cached forces when runtime signature changes", () => {
    const firstForce = vi.fn() as unknown as D3Force;
    const secondForce = vi.fn() as unknown as D3Force;
    const createForce = vi.fn()
      .mockReturnValueOnce(firstForce)
      .mockReturnValueOnce(secondForce);
    const registry = new Map([["d3/manyBody", { createForce }]]) as ForceRegistry;
    const sim = createSim();
    const cache: ForceInstanceCache = new Map();

    applyForcePipeline(
      sim as never,
      [spec({ strength: -10 })],
      registry,
      { dimensionality: 3 },
      cache,
      { runtimeSignature: "runtime:a", topologyGeneration: 1 },
    );
    applyForcePipeline(
      sim as never,
      [spec({ strength: -10 })],
      registry,
      { dimensionality: 3 },
      cache,
      { runtimeSignature: "runtime:b", topologyGeneration: 1 },
    );

    expect(createForce).toHaveBeenCalledTimes(2);
    expect(sim.forces.get("charge")).toBe(secondForce);
  });
});
