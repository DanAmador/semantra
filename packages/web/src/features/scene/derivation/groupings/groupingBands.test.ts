import { describe, expect, it } from "vitest";

import { bandRangeLabel, splitIntoBands, type BandPlan } from "./groupingBands";

const widths = (count: number): BandPlan => ({ count, method: "equal-width" });

describe("splitIntoBands: equal width (#211)", () => {
  it("splits the values' minimum to maximum into equal parts, the top value in the last Band", () => {
    const split = splitIntoBands([10.5, 50.5, 20.5, 30.5], widths(4));
    expect(split.bands.map((band) => [band.lo, band.hi, band.label])).toEqual([
      [10.5, 20.5, "10.5 to 20.5"],
      [20.5, 30.5, "20.5 to 30.5"],
      [30.5, 40.5, "30.5 to 40.5"],
      [40.5, 50.5, "40.5 to 50.5"],
    ]);
    expect([10.5, 20.49, 45, 50.5].map(split.bandOf)).toEqual([0, 0, 3, 3]);
  });

  it("puts a value on an edge between two Bands in the upper one, float noise or not", () => {
    const split = splitIntoBands([0, 1], widths(10));
    // 0.3 / 0.1 is 2.9999999999999996 in floating point: still the fourth Band.
    expect(split.bandOf(0.3)).toBe(3);
    expect(split.bandOf(0.5)).toBe(5);
    expect(split.bandOf(0.7)).toBe(7);
    expect(split.bandOf(1)).toBe(9);
    expect(split.bandOf(0)).toBe(0);
    const quarters = splitIntoBands([0, 1], widths(4));
    expect([0.25, 0.5, 0.75].map(quarters.bandOf)).toEqual([1, 2, 3]);
  });

  it("makes one Band, named by the value, when every value is the same", () => {
    const split = splitIntoBands([7, 7, 7], widths(4));
    expect(split.bands).toEqual([{ index: 0, lo: 7, hi: 7, label: "7", tone: { ramp: "one-hue", at: 0.5 } }]);
    expect(split.bandOf(7)).toBe(0);
  });

  it("makes no Band with no values", () => {
    const split = splitIntoBands([], widths(4));
    expect(split.bands).toEqual([]);
    expect(split.bandOf(3)).toBe(-1);
    // Values that are not numbers do not count.
    expect(splitIntoBands([Number.NaN, Number.POSITIVE_INFINITY], widths(4)).bands).toEqual([]);
  });
});

describe("splitIntoBands: equal counts (#211)", () => {
  const counts = (count: number): BandPlan => ({ ...widths(count), method: "equal-counts" });

  it("cuts a skewed number so each Band holds about as many values", () => {
    const values = [1, 1, 2, 2, 3, 3, 4, 100];
    const split = splitIntoBands(values, counts(4));
    expect(split.bands.map((band) => [band.lo, band.hi])).toEqual([
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 100],
    ]);
    const sizes = [0, 0, 0, 0];
    for (const value of values) sizes[split.bandOf(value)]! += 1;
    expect(sizes).toEqual([2, 2, 2, 2]);
    // Equal width would have put seven of the eight in the first Band.
    const even = splitIntoBands(values, widths(4));
    expect(values.filter((value) => even.bandOf(value) === 0)).toHaveLength(7);
  });

  it("keeps equal values in one Band, so a heavy tie leaves a Band empty rather than split", () => {
    const split = splitIntoBands([5, 5, 5, 5, 5, 9], counts(3));
    expect([5, 9].map(split.bandOf)).toEqual([0, 2]);
    // The middle Band is empty and has no width; the first runs up to where the last starts.
    expect(split.bands.map((band) => [band.lo, band.hi])).toEqual([
      [5, 9],
      [9, 9],
      [9, 9],
    ]);
  });

  it("puts a value on a cut in the upper Band", () => {
    const split = splitIntoBands([1, 2, 3, 4], counts(2));
    expect(split.bands.map((band) => [band.lo, band.hi])).toEqual([
      [1, 3],
      [3, 4],
    ]);
    expect([1, 2, 3, 4].map(split.bandOf)).toEqual([0, 0, 1, 1]);
  });
});

describe("a Band's name never repeats a neighbour's (#211 review)", () => {
  const names = (values: number[], plan: BandPlan) => splitIntoBands(values, plan).bands.map((band) => band.label);
  const distinct = (labels: string[]) => new Set(labels).size === labels.length;

  it("takes as many decimals as narrow Bands need, and no more where they already read apart", () => {
    expect(names([1000.1, 1000.3, 1000.5], widths(4))).toEqual([
      "1,000.1 to 1,000.2",
      "1,000.2 to 1,000.3",
      "1,000.3 to 1,000.4",
      "1,000.4 to 1,000.5",
    ]);
    // Wide Bands keep their short names.
    expect(names([10, 100.2], widths(4))).toEqual(["10 to 32.55", "32.55 to 55.1", "55.1 to 77.65", "77.65 to 100.2"]);
  });

  it("reads tiny numbers apart", () => {
    const labels = names([0.00012, 0.00013, 0.00015], widths(4));
    expect(distinct(labels)).toBe(true);
    expect(labels[0]).toMatch(/^0\.00012 to /);
  });

  it("reads a day of epoch milliseconds apart", () => {
    const start = Date.UTC(2024, 9, 4);
    const labels = names([start, start + 86_400_000], widths(4));
    expect(distinct(labels)).toBe(true);
    // Whole numbers of milliseconds: named by the whole values in each Band.
    expect(labels[0]).toBe("1,728,000,000,000 to 1,728,021,599,999");
  });

});

describe("a whole number's Bands are named by the whole values in them (#216 review, #210 question 16)", () => {
  const names = (values: number[], plan: BandPlan) => splitIntoBands(values, plan).bands.map((band) => band.label);

  it("names each Band of a count by its first and last whole value, never a fraction", () => {
    // 0 to 21 links in 4: equal width, so the edges fall at 5.25, 10.5 and 15.75.
    expect(names([0, 3, 21, 8], widths(4))).toEqual(["0 to 5", "6 to 10", "11 to 15", "16 to 21"]);
    // An edge on a whole value belongs to the upper Band: 10 to 50 in 4.
    expect(names([10, 50, 20, 30], widths(4))).toEqual(["10 to 19", "20 to 29", "30 to 39", "40 to 50"]);
  });

  it("names a Band holding one whole value by it, and groups thousands", () => {
    expect(names([0, 5], widths(4))).toEqual(["0 to 1", "2", "3", "4 to 5"]);
    expect(names([1000, 5000], widths(2))).toEqual(["1,000 to 2,999", "3,000 to 5,000"]);
  });

  it("does the same for equal counts, by the whole values each Band holds", () => {
    const split = splitIntoBands([1, 1, 2, 2, 3, 3, 4, 100], { ...widths(4), method: "equal-counts" });
    expect(split.bands.map((band) => band.label)).toEqual(["1", "2", "3", "4 to 100"]);
  });

  it("names Bands by range when any value is not whole", () => {
    expect(names([0, 2.5], widths(2))).toEqual(["0 to 1.25", "1.25 to 2.5"]);
  });
});

describe("bandRangeLabel", () => {
  it("reads a range short: a few significant digits, thousands grouped", () => {
    expect(bandRangeLabel(0, 1 / 3)).toBe("0 to 0.333");
    expect(bandRangeLabel(1234.5, 98765)).toBe("1,235 to 98,770");
    expect(bandRangeLabel(0.5, 0.5)).toBe("0.5");
  });
});
