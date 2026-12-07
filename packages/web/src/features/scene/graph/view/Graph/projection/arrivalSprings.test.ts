import { describe, expect, it } from "vitest";

import {
  ARRIVAL_FADE_ONLY_MS,
  ARRIVAL_MS,
  ARRIVAL_STAGGER_MAX_MS,
  ARRIVAL_STAGGER_STEP_MS,
  ArrivalSprings,
  arrivalGlide,
  arrivalOpacity,
  arrivalScale,
} from "./arrivalSprings";

const springs = (options: ConstructorParameters<typeof ArrivalSprings>[0] = {}) => {
  let time = 1_000;
  const arrivals = new ArrivalSprings({ enabled: true, now: () => time, ...options });
  return {
    arrivals,
    at: (ms: number) => {
      time = 1_000 + ms;
      arrivals.tick();
    },
  };
};

describe("the arrival curves", () => {
  it("scale springs from 0 past 1 and settles at exactly 1", () => {
    expect(arrivalScale(0)).toBe(0);
    const samples = Array.from({ length: 60 }, (_, index) => arrivalScale((index / 60) * ARRIVAL_MS));
    const peak = Math.max(...samples);
    expect(peak).toBeGreaterThan(1.05);
    expect(peak).toBeLessThan(1.2);
    expect(arrivalScale(ARRIVAL_MS)).toBe(1);
    expect(arrivalScale(ARRIVAL_MS * 3)).toBe(1);
  });

  it("opacity eases in early and holds at 1", () => {
    expect(arrivalOpacity(0)).toBe(0);
    expect(arrivalOpacity(ARRIVAL_MS * 0.2)).toBeGreaterThan(0.5);
    expect(arrivalOpacity(ARRIVAL_MS * 0.5)).toBe(1);
  });

  it("the glide eases out without overshoot and ends at 1", () => {
    let last = 0;
    for (let index = 0; index <= 40; index += 1) {
      const share = arrivalGlide((index / 40) * ARRIVAL_MS);
      expect(share).toBeGreaterThanOrEqual(last);
      expect(share).toBeLessThanOrEqual(1);
      last = share;
    }
    expect(arrivalGlide(0)).toBe(0);
    expect(arrivalGlide(ARRIVAL_MS)).toBe(1);
  });

  it("before its start a node is not drawn yet", () => {
    expect(arrivalScale(-10)).toBe(0);
    expect(arrivalOpacity(-10)).toBe(0);
    expect(arrivalGlide(-10)).toBe(0);
  });
});

describe("ArrivalSprings", () => {
  it("a pass's nodes arrive one after another, the wave capped", () => {
    const { arrivals } = springs();
    arrivals.begin(["a", "b", "c"]);
    expect(arrivals.elapsedMs("a")).toBe(0);
    expect(arrivals.elapsedMs("b")).toBe(-ARRIVAL_STAGGER_STEP_MS);
    expect(arrivals.elapsedMs("c")).toBe(-2 * ARRIVAL_STAGGER_STEP_MS);

    const many = Array.from({ length: 1_000 }, (_, index) => `n${index}`);
    const big = springs();
    big.arrivals.begin(many);
    expect(big.arrivals.elapsedMs("n999")).toBeGreaterThanOrEqual(-ARRIVAL_STAGGER_MAX_MS);
  });

  it("keeps a node arriving until its spring settles, then lets it go", () => {
    const { arrivals, at } = springs();
    arrivals.begin(["a", "b"]);
    expect(arrivals.hasArrivals()).toBe(true);
    at(ARRIVAL_MS - 1);
    expect(arrivals.isArriving("a")).toBe(true);
    at(ARRIVAL_MS + ARRIVAL_STAGGER_STEP_MS);
    expect(arrivals.isArriving("a")).toBe(false);
    expect(arrivals.isArriving("b")).toBe(false);
    expect(arrivals.hasArrivals()).toBe(false);
  });

  it("names the anchor a node glides out of", () => {
    const { arrivals } = springs();
    arrivals.begin(["a", "b"], (nodeId) => (nodeId === "b" ? "hub" : null));
    expect(arrivals.anchorOf("a")).toBeNull();
    expect(arrivals.anchorOf("b")).toBe("hub");
    expect(arrivals.springs("b")).toBe(true);
  });

  it("past the spring cap a pass only fades in, with no anchor search", () => {
    const { arrivals } = springs({ maxSprings: 2 });
    let asked = 0;
    arrivals.begin(["a", "b", "c"], () => {
      asked += 1;
      return "hub";
    });
    expect(asked).toBe(0);
    expect(arrivals.springs("a")).toBe(false);
    expect(arrivals.anchorOf("a")).toBeNull();
    expect(arrivals.isArriving("c")).toBe(true);
  });

  it("under reduced motion a pass only fades in, short and all at once", () => {
    const { arrivals, at } = springs({ motionReduced: () => true });
    arrivals.begin(["a", "b"], () => "hub");
    expect(arrivals.springs("a")).toBe(false);
    expect(arrivals.anchorOf("a")).toBeNull();
    expect(arrivals.elapsedMs("b")).toBe(0);
    at(ARRIVAL_FADE_ONLY_MS);
    expect(arrivals.hasArrivals()).toBe(false);
  });

  it("a node that leaves while arriving stops arriving", () => {
    const { arrivals } = springs();
    arrivals.begin(["a", "b"]);
    arrivals.cancel("a");
    expect(arrivals.isArriving("a")).toBe(false);
    expect(arrivals.isArriving("b")).toBe(true);
  });

  it("a node arriving again starts over", () => {
    const { arrivals, at } = springs();
    arrivals.begin(["a"]);
    at(ARRIVAL_MS / 2);
    arrivals.begin(["a"]);
    expect(arrivals.elapsedMs("a")).toBe(0);
  });

  it("clear ends every arrival", () => {
    const { arrivals } = springs();
    arrivals.begin(["a"]);
    arrivals.clear();
    expect(arrivals.hasArrivals()).toBe(false);
  });

  it("is off under vitest unless a test opts in", () => {
    const arrivals = new ArrivalSprings();
    arrivals.begin(["a"]);
    expect(arrivals.hasArrivals()).toBe(false);
  });
});
