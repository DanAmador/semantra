import { afterEach, describe, expect, it, vi } from "vitest";

import { buildOrderedTimeline } from "./orderedTimeline";

import { timelineThresholds } from "@/entities/query/model/orderSteps";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const { openPanel } = vi.hoisted(() => ({ openPanel: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", () => ({ openPanel }));

describe("timelineThresholds", () => {
  it("orders numbers as numbers and text as text, once each", () => {
    expect(timelineThresholds([10, 2, "2", 1, null, ""])).toEqual({ values: ["1", "2", "10"], bucketed: false });
    expect(timelineThresholds(["pear", "apple", "fig"]).values).toEqual(["apple", "fig", "pear"]);
  });

  it("buckets many values by quantile, keeping the largest", () => {
    const { values, bucketed } = timelineThresholds(Array.from({ length: 1000 }, (_, index) => index + 1), 4);
    expect(bucketed).toBe(true);
    expect(values).toEqual(["250", "500", "750", "1000"]);
  });
});

describe("timelineThresholds on dates", () => {
  const days = (from: string, count: number): string[] =>
    Array.from({ length: count }, (_, index) => new Date(Date.parse(from) + index * 86_400_000).toISOString().slice(0, 10));

  it("steps a year-long vault by month, cut at each month's end and read like Mar 2026", () => {
    const result = timelineThresholds(days("2026-01-01", 365), 20);
    expect(result.unit).toBe("month");
    expect(result.bucketed).toBe(false);
    expect(result.values).toHaveLength(12);
    expect(result.values[0]).toBe("2026-01-31T23:59:59Z");
    expect(result.values[1]).toBe("2026-02-28T23:59:59Z");
    expect(result.values[11]).toBe("2026-12-31T23:59:59Z");
    expect(result.labels?.slice(0, 3)).toEqual(["Jan 2026", "Feb 2026", "Mar 2026"]);
  });

  it("steps a one-week vault by day", () => {
    const result = timelineThresholds(days("2026-03-02", 7));
    expect(result.unit).toBe("day");
    expect(result.values).toHaveLength(7);
    expect(result.values[0]).toBe("2026-03-02T23:59:59Z");
    expect(result.labels?.[0]).toBe("2 Mar 2026");
    expect(result.labels?.[6]).toBe("8 Mar 2026");
  });

  it("takes the finest unit that fits: week of a Monday, a year when nothing else fits", () => {
    const weeks = timelineThresholds(days("2026-01-01", 365), 60);
    expect(weeks.unit).toBe("week");
    expect(weeks.values[0]).toBe("2026-01-04T23:59:59Z");
    expect(weeks.labels?.[0]).toBe("week of 29 Dec 2025");
    expect(weeks.labels?.[1]).toBe("week of 5 Jan 2026");
    const years = timelineThresholds(["2020-03-01", "2020-05-01", "2020-09-01", "2021-02-01", "2021-05-01", "2021-09-01", "2022-05-01"], 3);
    expect(years.unit).toBe("year");
    expect(years.values).toEqual(["2020-12-31T23:59:59Z", "2021-12-31T23:59:59Z", "2022-12-31T23:59:59Z"]);
    expect(years.labels).toEqual(["2020", "2021", "2022"]);
  });

  it("counts only the units that hold a value, and ignores empty values", () => {
    const result = timelineThresholds(["2026-03-17", "", null, undefined, "  ", "2026-03-20", "2026-07-02"], 4);
    expect(result.unit).toBe("day");
    expect(result.values).toEqual(["2026-03-17T23:59:59Z", "2026-03-20T23:59:59Z", "2026-07-02T23:59:59Z"]);
    expect(result.labels).toEqual(["17 Mar 2026", "20 Mar 2026", "2 Jul 2026"]);
  });

  it("reads timestamps as the vault gives them, by their written date", () => {
    const result = timelineThresholds(["2026-03-17T09:12", "2026-03-17T23:59:59.500Z", "2026-03-18 08:00:00", "2026-03-19T01:00:00+02:00"]);
    expect(result.values).toEqual(["2026-03-17T23:59:59Z", "2026-03-18T23:59:59Z", "2026-03-19T23:59:59Z"]);
  });

  it("falls back to the old behaviour for text that is not wholly dates, and for numbers", () => {
    expect(timelineThresholds(["2026-03-17", "someday"])).toEqual({ values: ["2026-03-17", "someday"], bucketed: false });
    expect(timelineThresholds(["2026-02-31", "2026-03-01"]).labels).toBeUndefined();
    expect(timelineThresholds([2026, 2027, "2028"])).toEqual({ values: ["2026", "2027", "2028"], bucketed: false });
    expect(timelineThresholds([2026, "2026-03-17"]).labels).toBeUndefined();
  });

  it("keeps the quantile buckets when even the year steps are too many", () => {
    const result = timelineThresholds(Array.from({ length: 12 }, (_, index) => `${2000 + index}-06-01`), 4);
    expect(result.bucketed).toBe(true);
    expect(result.labels).toBeUndefined();
  });

  it("cuts thresholds the hide filter's > keeps correct: every written moment of a unit is not above its end", () => {
    const { values } = timelineThresholds(["2026-03-31", "2026-03-31T23:59:59Z", "2026-03-31T23:59:59.999Z", "2026-04-01"], 2);
    const [march] = values;
    for (const inMarch of ["2026-03-01", "2026-03-31", "2026-03-31T00:00", "2026-03-31T23:59:59Z", "2026-03-31T23:59:59.999Z"]) {
      expect(inMarch.localeCompare(march!)).toBeLessThanOrEqual(0);
    }
    expect("2026-04-01".localeCompare(march!)).toBeGreaterThan(0);
    expect("2026-04-01T00:00".localeCompare(march!)).toBeGreaterThan(0);
  });
});

describe("buildOrderedTimeline", () => {
  afterEach(() => {
    useNamedQueryStore.setState({ queries: [] });
    useSequenceStore.getState().setSequences([]);
    openPanel.mockClear();
  });

  it("opens the Timeline Panel for a Timeline it makes, and not when it makes none (scene-ux R11)", () => {
    expect(buildOrderedTimeline({ id: "none", title: "None", orderBy: "x", values: [] })).toBeNull();
    expect(openPanel).not.toHaveBeenCalled();
    buildOrderedTimeline({ id: "tl", title: "Releases", orderBy: "releaseOrder", values: ["1"] });
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(openPanel).toHaveBeenCalledWith("timeline", { unfold: false });
  });

  it("makes one hide query per Block, all off, and an active Timeline of cumulative Blocks", () => {
    const sequence = buildOrderedTimeline({ id: "tl", title: "Releases", orderBy: "releaseOrder", values: ["1", "2"] });
    const hides = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("tl:hide:"));
    expect(hides.map((query) => [query.enabled, query.action, query.producer])).toEqual([
      [false, "hide", { kind: "pipeline", source: { kind: "all" }, effectors: [{ kind: "filter", attr: "releaseOrder", op: ">", value: "1" }] }],
      [false, "hide", { kind: "pipeline", source: { kind: "all" }, effectors: [{ kind: "filter", attr: "releaseOrder", op: ">", value: "2" }] }],
    ]);
    expect(sequence?.blocks.map((block) => [block.label, block.enables])).toEqual([
      ["releaseOrder 1", [hides[0]!.handle]],
      ["releaseOrder 2", [hides[1]!.handle]],
    ]);
    expect(useSequenceStore.getState().activeSequenceId).toBe("tl");
  });

  it("labels each Block with the spec's date labels when it has them", () => {
    const sequence = buildOrderedTimeline({
      id: "tl",
      title: "Created",
      orderBy: "created",
      values: ["2026-03-31T23:59:59Z", "2026-04-30T23:59:59Z"],
      labels: ["Mar 2026", "Apr 2026"],
      bucketed: false,
    });
    expect(sequence?.blocks.map((block) => block.label)).toEqual(["Mar 2026", "Apr 2026"]);
    const hides = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("tl:hide:"));
    expect(hides[0]!.producer).toMatchObject({ effectors: [{ op: ">", value: "2026-03-31T23:59:59Z" }] });
  });

  it("makes nothing without values", () => {
    expect(buildOrderedTimeline({ id: "tl", title: "x", orderBy: "y", values: [] })).toBeNull();
  });
});
