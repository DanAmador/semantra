import { describe, it, expect, beforeEach } from "vitest";

import { renderQueue } from "./renderQueue";

describe("renderQueue", () => {
  beforeEach(() => {
    // Reset state before each test
    const internal = renderQueue as unknown as {
      frameRequestCounter: number;
      continuousReasons: Map<string, number>;
      continuousTotal: number;
      listeners: Set<() => void>;
      activeBooleans: Set<string>;
    };
    internal.frameRequestCounter = 0;
    internal.continuousReasons.clear();
    internal.continuousTotal = 0;
    internal.listeners.clear();
    internal.activeBooleans.clear();
  });

  it("should request one-shot frames", () => {
    let fired = 0;
    const unsub = renderQueue.subscribe(() => { fired++; });
    renderQueue.requestFrame("test");
    expect(renderQueue.getState().frameRequestCounter).toBe(1);
    expect(fired).toBe(1);
    unsub();
  });

  it("should manage continuous reasons with ref-counting", () => {
    renderQueue.beginContinuous("a");
    expect(renderQueue.getState().continuousTotal).toBe(1);
    renderQueue.beginContinuous("a");
    expect(renderQueue.getState().continuousTotal).toBe(2);
    renderQueue.endContinuous("a");
    expect(renderQueue.getState().continuousTotal).toBe(1);
    renderQueue.endContinuous("a");
    expect(renderQueue.getState().continuousTotal).toBe(0);
  });

  it("should support idempotent setContinuous convenience", () => {
    renderQueue.setContinuous("b", true);
    expect(renderQueue.getState().continuousTotal).toBe(1);
    renderQueue.setContinuous("b", true); // Idempotent
    expect(renderQueue.getState().continuousTotal).toBe(1);
    renderQueue.setContinuous("b", false);
    expect(renderQueue.getState().continuousTotal).toBe(0);
  });
});
