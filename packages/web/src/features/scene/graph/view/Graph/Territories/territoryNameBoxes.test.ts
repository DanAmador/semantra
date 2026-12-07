import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clearTerritoryNameBoxes,
  getTerritoryNameBoxes,
  publishTerritoryNameBoxes,
  useTerritoryNameBoxesStore,
} from "./territoryNameBoxes";

const box = (x: number) => ({ x0: x, x1: x + 50, y0: 10, y1: 30 });

afterEach(() => {
  clearTerritoryNameBoxes();
});

describe("territoryNameBoxes store", () => {
  it("starts empty", () => {
    expect(getTerritoryNameBoxes()).toEqual([]);
  });

  it("publishes the boxes for the getter to read", () => {
    publishTerritoryNameBoxes([box(0), box(100)]);
    expect(getTerritoryNameBoxes()).toEqual([box(0), box(100)]);
  });

  it("skips the write when the boxes are the same values", () => {
    publishTerritoryNameBoxes([box(0)]);
    const listener = vi.fn();
    const unsubscribe = useTerritoryNameBoxesStore.subscribe(listener);
    publishTerritoryNameBoxes([{ ...box(0) }]);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("writes when a box moves or the count changes", () => {
    publishTerritoryNameBoxes([box(0)]);
    const listener = vi.fn();
    const unsubscribe = useTerritoryNameBoxesStore.subscribe(listener);
    publishTerritoryNameBoxes([box(1)]);
    publishTerritoryNameBoxes([box(1), box(100)]);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("clears to empty, and does not write again when already empty", () => {
    publishTerritoryNameBoxes([box(0)]);
    const listener = vi.fn();
    const unsubscribe = useTerritoryNameBoxesStore.subscribe(listener);
    clearTerritoryNameBoxes();
    expect(getTerritoryNameBoxes()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
    clearTerritoryNameBoxes();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("publishing an empty list when nothing is shown does not write", () => {
    const listener = vi.fn();
    const unsubscribe = useTerritoryNameBoxesStore.subscribe(listener);
    publishTerritoryNameBoxes([]);
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });
});
