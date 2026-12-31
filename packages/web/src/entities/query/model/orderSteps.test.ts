import { describe, expect, it } from "vitest";

import { compareValues, comparePredicate, orderFieldKind, stepIndexOf, timelineThresholds } from "./orderSteps";

// The fix wave (semantra/order-by/review): one order for the sort, the filter and membership.
describe("one comparator for the steps, the filter and the Groups (review finding 2)", () => {
  const mixed = [1, 2, 10, "high"];

  it("sorts numbers as numbers before text", () => {
    expect(timelineThresholds(mixed).values).toEqual(["1", "2", "10", "high"]);
    expect(["high", "10", "", "2"].sort(compareValues)).toEqual(["", "2", "10", "high"]);
  });

  it("grows cumulatively: each step shows everything the step before it showed", () => {
    const { values } = timelineThresholds(mixed);
    const shown = values.map((threshold) => mixed.filter((value) => !comparePredicate(value, ">", threshold)).map(String));
    expect(shown).toEqual([["1"], ["1", "2"], ["1", "2", "10"], ["1", "2", "10", "high"]]);
  });

  it("puts each value in its own step", () => {
    const { values } = timelineThresholds(mixed);
    expect(mixed.map((value) => stepIndexOf(values, value))).toEqual([0, 1, 2, 3]);
  });
});

describe("weeks before 1970 (review finding 9)", () => {
  it("names a week by its Monday and cuts it at its Sunday", () => {
    // 1955-04-12 was a Tuesday.
    expect(timelineThresholds(["1955-04-12"], 12, "week")).toMatchObject({ values: ["1955-04-17T23:59:59Z"], labels: ["week of 11 Apr"] });
  });

  it("keeps two days a week apart in two weeks", () => {
    const { values, labels } = timelineThresholds(["1969-12-20", "1969-12-27"], 12, "week");
    expect(labels).toEqual(["week of 15 Dec", "week of 22 Dec"]);
    expect(["1969-12-20", "1969-12-27"].map((day) => stepIndexOf(values, day))).toEqual([0, 1]);
  });
});

describe("epoch timestamps step as dates (review finding 4)", () => {
  const at = (iso: string) => Date.parse(iso);
  // A vault's `modified` (core's vaultBundle) is epoch milliseconds: one per note.
  const modified = ["2026-01-15T10:00:00Z", "2026-03-02T08:30:00Z", "2026-03-31T23:59:59.999Z", "2026-07-04T12:00:00Z"].map(at);

  it("reads epoch milliseconds as dates, labelled like dates, with numeric cuts the filter compares as numbers", () => {
    const result = timelineThresholds(modified, 3);
    expect(result.unit).toBe("month");
    expect(result.labels).toEqual(["Jan 2026", "Mar 2026", "Jul 2026"]);
    expect(result.values).toEqual([at("2026-02-01T00:00:00Z") - 1, at("2026-04-01T00:00:00Z") - 1, at("2026-08-01T00:00:00Z") - 1].map(String));
    expect(modified.map((value) => stepIndexOf(result.values, value))).toEqual([0, 1, 1, 2]);
    expect(comparePredicate(at("2026-04-01T00:00:00Z"), ">", result.values[1]!)).toBe(true);
  });

  it("reads epoch seconds the same way", () => {
    const seconds = modified.map((ms) => Math.floor(ms / 1000));
    const result = timelineThresholds(seconds, 3);
    expect(result.labels).toEqual(["Jan 2026", "Mar 2026", "Jul 2026"]);
    expect(result.values[0]).toBe(String(at("2026-02-01T00:00:00Z") / 1000 - 1));
    expect(seconds.map((value) => stepIndexOf(result.values, value))).toEqual([0, 1, 1, 2]);
  });

  it("reads them as text too (a Grouping reads values as strings)", () => {
    expect(timelineThresholds(modified.map(String), 3).labels).toEqual(["Jan 2026", "Mar 2026", "Jul 2026"]);
  });

  it("leaves ordinary numbers alone: small ones, fractions, and a field with one value outside 2000 to 2100", () => {
    expect(timelineThresholds([1, 2, 3]).labels).toBeUndefined();
    expect(timelineThresholds([1_761_234_567_890.5]).labels).toBeUndefined();
    expect(timelineThresholds([...modified, 5]).labels).toBeUndefined();
    expect(timelineThresholds([at("1990-01-01T00:00:00Z"), ...modified]).labels).toBeUndefined();
  });
});

describe("written dates mixed with epoch milliseconds (ticket 365)", () => {
  const at = (iso: string) => Date.parse(iso);
  // A vault's `created`: the file's time, or the note's own words.
  const created = [at("2026-01-31T23:59:59.999Z"), "2026-01-05", at("2026-02-01T00:00:00Z"), "2026-02-28T23:59:59Z", "2026-04-02"];

  it("is a date field with calendar steps, and each value first shows in its own month", () => {
    expect(orderFieldKind(created)).toBe("date");
    const { values, labels, unit } = timelineThresholds(created, 3);
    expect(unit).toBe("month");
    expect(labels).toEqual(["Jan 2026", "Feb 2026", "Apr 2026"]);
    expect(created.map((value) => stepIndexOf(values, value))).toEqual([0, 0, 1, 1, 2]);
    // Each step keeps what the one before it showed, in both forms.
    const shown = values.map((cut) => created.filter((value) => !comparePredicate(value, ">", cut)).length);
    expect(shown).toEqual([2, 4, 5]);
  });

  it("compares the two forms of cut on time, so a step is kept when a note writes the first date", () => {
    const numeric = String(at("2026-02-01T00:00:00Z") - 1);
    expect(compareValues("2026-01-31T23:59:59Z", numeric)).toBe(0);
    expect(compareValues("2026-02-28T23:59:59Z", numeric)).toBeGreaterThan(0);
    expect(compareValues(numeric, "2026-02-28T23:59:59Z")).toBeLessThan(0);
  });

  it("is not a date field when a value is neither, and its steps still only grow", () => {
    for (const stray of [5, 2026, "someday", Math.floor(at("2026-01-01") / 1000)]) {
      const mixed = [...created, stray];
      expect(orderFieldKind(mixed)).toBe("other");
      const { values, labels } = timelineThresholds(mixed);
      expect(labels).toBeUndefined();
      expect(values.map((cut) => mixed.filter((value) => !comparePredicate(value, ">", cut)).length)).toEqual([1, 2, 3, 4, 5, 6]);
    }
  });
});
