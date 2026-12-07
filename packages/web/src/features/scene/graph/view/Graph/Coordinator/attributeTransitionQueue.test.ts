import { describe, expect, it, vi } from "vitest";

import {
  LerpTransitionQueue,
  type LerpSample,
} from "./attributeTransitionQueue";

describe("LerpTransitionQueue", () => {
  it("applies non-lerpable pending changes immediately on processQueue", () => {
    const q = new LerpTransitionQueue(100);
    q.setPending("n1", "opacity", 0, 1, false);
    expect(q.getValue("n1", "opacity")).toBeUndefined();
    q.processQueue();
    expect(q.getValue("n1", "opacity")).toBe(1);
    expect(q.hasActiveLerps()).toBe(false);
  });

  it("turns lerpable pending changes into active lerps", () => {
    const q = new LerpTransitionQueue(100);
    q.setPending("n1", "opacity", 0, 1, true);
    q.processQueue();
    expect(q.hasActiveLerps()).toBe(true);
  });

  it("interpolates toward the target and completes at the duration", () => {
    const q = new LerpTransitionQueue(100);
    q.setPending("n1", "opacity", 0, 1, true);
    q.processQueue();

    const mid: LerpSample[] = [];
    q.tick(50, (s) => mid.push(s));
    expect(mid).toHaveLength(1);
    expect(mid[0].value).toBeGreaterThan(0);
    expect(mid[0].value).toBeLessThan(1);
    expect(q.hasActiveLerps()).toBe(true);

    q.tick(50, () => {});
    expect(q.getValue("n1", "opacity")).toBe(1);
    expect(q.hasActiveLerps()).toBe(false);
  });

  it("removeInFlight drops pending/active but keeps current values", () => {
    const q = new LerpTransitionQueue(100);
    q.setValue("n1", "opacity", 0.5);
    q.setPending("n1", "opacity", 0.5, 1, true);
    q.processQueue();
    q.removeInFlight("n1");
    expect(q.hasActiveLerps()).toBe(false);
    expect(q.getValue("n1", "opacity")).toBe(0.5);
  });

  it("remove drops everything for an entity, scoped by id prefix", () => {
    const q = new LerpTransitionQueue(100);
    q.setValue("n1", "opacity", 0.5);
    q.setValue("n10", "opacity", 0.9);
    q.remove("n1");
    expect(q.getValue("n1", "opacity")).toBeUndefined();
    expect(q.getValue("n10", "opacity")).toBe(0.9);
  });

  it("clear resets all state", () => {
    const q = new LerpTransitionQueue(100);
    q.setValue("n1", "opacity", 0.5);
    q.setPending("n1", "opacity", 0.5, 1, true);
    q.processQueue();
    q.clear();
    expect(q.hasActiveLerps()).toBe(false);
    expect(q.getValue("n1", "opacity")).toBeUndefined();
  });

  it("does not emit samples when there are no active lerps", () => {
    const q = new LerpTransitionQueue(100);
    const onSample = vi.fn();
    q.tick(16, onSample);
    expect(onSample).not.toHaveBeenCalled();
  });
});
