import { describe, expect, it } from "vitest";

import { migrateGroupingLines } from "./legacyGroupings";

import { byId } from "@/entities/query/model/derivedQuery";
import type { GroupingProducer } from "@/entities/query/model/grouping";
import { TOUR_GROUPING_ID_PREFIX } from "@/entities/query/model/groupingIds";
import { isLiveGrouping, liveGroupingQuery } from "@/entities/query/model/liveGrouping";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";

const line = (id: string, patch: Partial<GroupingProducer> = {}, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id.replace(/\W/g, ""),
  origin: "user",
  ...extra,
  producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: false, outline: false, ...patch },
});

const hideOf = (lineId: string): NamedQuery => ({
  id: `group-hide:${lineId}:src`,
  handle: `hidden${lineId.replace(/\W/g, "")}`,
  origin: "user",
  action: "hide",
  parentId: lineId,
  producer: { kind: "pipeline", source: byId(["n1"]), effectors: [] },
});

const producerOf = (queries: readonly NamedQuery[], id: string) => queries.find((q) => q.id === id)?.producer as
  | GroupingProducer
  | undefined;

describe("migrateGroupingLines (spec §7.6)", () => {
  it("leaves a doc that has the live Group by alone", () => {
    const queries = [liveGroupingQuery({ keys: [{ kind: "folder" }] }, new Set()), line("grouping:a")];
    expect(migrateGroupingLines(queries, [])).toBe(queries);
  });

  it("leaves a doc with no Grouping line alone", () => {
    const queries = [hideOf("grouping:gone")];
    expect(migrateGroupingLines(queries, [])).toBe(queries);
  });

  it("makes the drawn line live and drops it when nothing references it", () => {
    const out = migrateGroupingLines(
      [line("grouping:a", { arrange: true, outline: true, groupColors: { src: "#112233" }, hiddenTerritories: ["x"] })],
      []
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: "grouping:live",
      origin: "system",
      producer: { arrange: true, outline: true, groupColors: { src: "#112233" }, hiddenTerritories: ["x"] },
    });
  });

  it("keeps a referenced line as a copy with its switches cleared, and its hide still on it", () => {
    const hide = hideOf("grouping:a");
    const out = migrateGroupingLines([line("grouping:a", { arrange: true, outline: true }), hide], []);
    expect(producerOf(out, "grouping:a")).toMatchObject({ arrange: false, outline: false });
    expect(out.find((q) => q.id === "grouping:live")).toBeDefined();
    expect(out).toContainEqual(hide);
  });

  it("keeps a line a Block names, and drops an unreferenced switched-off one", () => {
    const blocks = [{ id: "s", title: "Tour", blocks: [{ id: "b", enables: ["groupingb"] }] }];
    const out = migrateGroupingLines(
      [line("grouping:a", { outline: true }), line("grouping:b", {}, { enabled: false }), line("grouping:c", {}, { enabled: false })],
      blocks
    );
    expect(out.map((q) => q.id).sort()).toEqual(["grouping:b", "grouping:live"]);
  });

  it("makes the newest line live, off, when no line draws", () => {
    const out = migrateGroupingLines([line("grouping:a", {}, { enabled: false })], []);
    expect(out).toEqual([
      expect.objectContaining({
        id: "grouping:live",
        enabled: false,
        producer: expect.objectContaining({ arrange: false, outline: false }),
      }),
    ]);
  });

  it("moves the fold of the line that became live onto it", () => {
    const fold: NamedQuery = {
      id: "group-fold:grouping:a",
      handle: "folded",
      origin: "user",
      action: "hide",
      parentId: "grouping:a",
      producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "part" }, effectors: [] },
    };
    const out = migrateGroupingLines([line("grouping:a", { outline: true }), fold], []);
    expect(out.find((q) => q.handle === "folded")).toMatchObject({
      id: "group-fold:grouping:live",
      parentId: "grouping:live",
    });
  });

  it("drops the fold of a dropped line that did not become live", () => {
    const fold: NamedQuery = {
      id: "group-fold:grouping:b",
      handle: "folded",
      origin: "user",
      action: "hide",
      parentId: "grouping:b",
      producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "part" }, effectors: [] },
    };
    const out = migrateGroupingLines([line("grouping:a", { outline: true }), line("grouping:b"), fold], []);
    expect(out.find((q) => q.id === "grouping:b")).toBeUndefined();
    expect(out.find((q) => q.handle === "folded")).toBeUndefined();
  });

  it("leaves the fold of a kept copy that did not become live where it is", () => {
    const fold: NamedQuery = {
      id: "group-fold:grouping:b",
      handle: "folded",
      origin: "user",
      action: "hide",
      parentId: "grouping:b",
      producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "part" }, effectors: [] },
    };
    const out = migrateGroupingLines(
      [line("grouping:a", { outline: true }), line("grouping:b"), hideOf("grouping:b"), fold],
      []
    );
    expect(out.find((q) => q.handle === "folded")).toMatchObject({ id: "group-fold:grouping:b", parentId: "grouping:b" });
  });

  describe("which line the Scene draws", () => {
    it("is the outline holder over the arrange holder (CR10), and the live line arranges and outlines when both held a switch", () => {
      const out = migrateGroupingLines(
        [
          line("grouping:arr", { arrange: true }),
          line("grouping:out", { outline: true, keys: [{ kind: "algorithm", algorithm: "louvain" }] }),
        ],
        []
      );
      expect(out).toHaveLength(1);
      expect(isLiveGrouping(out[0]!)).toBe(true);
      expect(producerOf(out, "grouping:live")).toMatchObject({
        keys: [{ kind: "algorithm", algorithm: "louvain" }],
        arrange: true,
        outline: true,
      });
    });

    it("keeps an outline-only Scene outline-only: Arrange stays off", () => {
      const out = migrateGroupingLines([line("grouping:out", { outline: true })], []);
      expect(producerOf(out, "grouping:live")).toMatchObject({ arrange: false, outline: true });
    });

    it("keeps an arrange-only Scene arrange-only: Outline stays off", () => {
      const out = migrateGroupingLines([line("grouping:arr", { arrange: true })], []);
      expect(producerOf(out, "grouping:live")).toMatchObject({ arrange: true, outline: false });
    });

    it("is the arrange holder when nothing outlines", () => {
      const out = migrateGroupingLines(
        [line("grouping:a", { keys: [{ kind: "folder" }] }), line("grouping:arr", { arrange: true, keys: [{ kind: "field", field: "kind" }] })],
        []
      );
      expect(producerOf(out, "grouping:live")).toMatchObject({ keys: [{ kind: "field", field: "kind" }], arrange: true, outline: false });
    });

    it("ignores a switched-off holder: the Scene did not draw it", () => {
      const out = migrateGroupingLines(
        [
          line("grouping:off", { outline: true, arrange: true, keys: [{ kind: "field", field: "kind" }] }, { enabled: false }),
          line("grouping:on", { outline: true, keys: [{ kind: "folder" }] }),
        ],
        []
      );
      expect(producerOf(out, "grouping:live")?.keys).toEqual([{ kind: "folder" }]);
    });

    it("with no holder is the newest line, keeping its own switches so Group on still draws (F25)", () => {
      const out = migrateGroupingLines(
        [
          line("grouping:old", { enabledSeq: 1, keys: [{ kind: "field", field: "kind" }] }, { enabled: false }),
          line("grouping:new", { enabledSeq: 5, arrange: true, outline: true }, { enabled: false }),
        ],
        []
      );
      expect(out).toEqual([
        expect.objectContaining({
          id: "grouping:live",
          enabled: false,
          producer: expect.objectContaining({ keys: [{ kind: "folder" }], arrange: true, outline: true }),
        }),
      ]);
    });

    it("with no holder and no stamps is the last listed line", () => {
      const out = migrateGroupingLines(
        [
          line("grouping:first", { keys: [{ kind: "field", field: "kind" }] }, { enabled: false }),
          line("grouping:last", { keys: [{ kind: "folder" }] }, { enabled: false }),
        ],
        []
      );
      expect(producerOf(out, "grouping:live")?.keys).toEqual([{ kind: "folder" }]);
    });
  });

  describe("what the live line carries", () => {
    it("takes the line's scope, paintNodes, enabledSeq and enabled", () => {
      const out = migrateGroupingLines(
        [line("grouping:a", { outline: true, scope: { kind: "byKind", nodeKind: "part" }, paintNodes: true, enabledSeq: 7 }, { enabled: true })],
        []
      );
      expect(out[0]).toMatchObject({
        enabled: true,
        producer: { scope: { kind: "byKind", nodeKind: "part" }, paintNodes: true, enabledSeq: 7 },
      });
    });

    it("is labelled in the query grammar's words for its keys", () => {
      const out = migrateGroupingLines([line("grouping:a", { outline: true })], []);
      expect(out[0]?.label).toBe("group by folder");
    });
  });

  describe("the live handle", () => {
    it("is groupby", () => {
      const out = migrateGroupingLines([line("grouping:a", { outline: true })], []);
      expect(out[0]?.handle).toBe("groupby");
    });

    it("is unique when a kept query already holds groupby (a handle clash)", () => {
      const holder = line("grouping:old", {}, { handle: "groupby" });
      const hide = hideOf("grouping:old");
      const out = migrateGroupingLines([holder, hide, line("grouping:a", { outline: true })], []);
      const handles = out.map((q) => q.handle);
      expect(new Set(handles).size).toBe(handles.length);
      expect(out.find((q) => q.id === "grouping:old")?.handle).toBe("groupby");
      expect(out.find((q) => q.id === "grouping:live")?.handle).toBe("groupby2");
    });

    it("is groupby when the dropped line was the one holding it", () => {
      const out = migrateGroupingLines([line("grouping:a", { outline: true }, { handle: "groupby" })], []);
      expect(out[0]?.handle).toBe("groupby");
    });
  });

  describe("referenced lines (R22)", () => {
    it("keeps the line a hide's parent names, a path stop on its Group, and a byQueryResult on it", () => {
      const path: NamedQuery = {
        id: "q-path",
        handle: "route",
        origin: "user",
        producer: {
          kind: "pipeline",
          source: { kind: "path", stops: [{ kind: "inGroup", grouping: "grouping:p", group: "g1" }, byId(["z"])] },
          effectors: [],
        },
      } as NamedQuery;
      const reader: NamedQuery = {
        id: "q-read",
        handle: "reader",
        origin: "user",
        producer: { kind: "pipeline", source: { kind: "byQueryResult", queryId: resultIdForNamedQuery(line("grouping:r")) }, effectors: [] },
      } as NamedQuery;
      const out = migrateGroupingLines(
        [line("grouping:drawn", { outline: true }), line("grouping:p"), line("grouping:r"), line("grouping:n"), path, reader],
        []
      );
      const ids = out.filter((q) => q.producer.kind === "grouping").map((q) => q.id).sort();
      expect(ids).toEqual(["grouping:live", "grouping:p", "grouping:r"]);
    });

    it("clears arrange and outline on every kept copy (R26) and changes nothing else on it", () => {
      const kept = line("grouping:k", { arrange: true, outline: true, hiddenTerritories: ["t"], groupColors: { a: "#000000" } }, { enabled: true });
      const other = line("grouping:other", { outline: true, enabledSeq: 9 });
      const out = migrateGroupingLines([kept, hideOf("grouping:k"), other], []);
      expect(out.find((q) => q.id === "grouping:k")).toEqual({
        ...kept,
        producer: { ...kept.producer, arrange: false, outline: false },
      });
      for (const q of out) {
        if (q.producer.kind === "grouping" && !isLiveGrouping(q)) {
          expect(q.producer).toMatchObject({ arrange: false, outline: false });
        }
      }
    });
  });

  describe("a stored demo tour", () => {
    const tourLine = (slug: string, patch: Partial<GroupingProducer> = {}) =>
      line(`${TOUR_GROUPING_ID_PREFIX}${slug}`, patch, { enabled: false });
    const tourBlocks = [
      { id: "tour", title: "Tour", blocks: [{ id: "b1", enables: ["groupfolder"] }, { id: "b2", enables: ["groupclusters"] }] },
    ];

    it("clears a tour line that still arranges and makes no live line from it", () => {
      const queries = [
        tourLine("folder", { arrange: true, outline: true }),
        tourLine("clusters", { arrange: true }),
      ].map((q, i) => ({ ...q, handle: i === 0 ? "groupfolder" : "groupclusters" }));
      const out = migrateGroupingLines(queries, tourBlocks);
      expect(out.some(isLiveGrouping)).toBe(false);
      expect(out.map((q) => q.id)).toEqual([`${TOUR_GROUPING_ID_PREFIX}folder`, `${TOUR_GROUPING_ID_PREFIX}clusters`]);
      for (const q of out) expect(q.producer).toMatchObject({ arrange: false, outline: false });
    });

    it("never takes the look from an enabled, arranging tour line an older build saved mid-tour", () => {
      const out = migrateGroupingLines(
        [
          { ...line(`${TOUR_GROUPING_ID_PREFIX}folder`, { arrange: true, outline: true }), handle: "groupfolder" },
          line("grouping:mine", { keys: [{ kind: "field", field: "kind" }] }),
        ],
        tourBlocks
      );
      expect(producerOf(out, "grouping:live")).toMatchObject({ keys: [{ kind: "field", field: "kind" }] });
      expect(producerOf(out, `${TOUR_GROUPING_ID_PREFIX}folder`)).toMatchObject({ arrange: false, outline: false });
    });

    it("makes no live line from an enabled, arranging tour line alone", () => {
      const out = migrateGroupingLines(
        [{ ...line(`${TOUR_GROUPING_ID_PREFIX}folder`, { arrange: true, outline: true }), handle: "groupfolder" }],
        tourBlocks
      );
      expect(out.some(isLiveGrouping)).toBe(false);
    });

    it("still lets a visitor's drawn line become live beside the tour's copies", () => {
      const out = migrateGroupingLines(
        [
          { ...tourLine("folder", { arrange: true }), handle: "groupfolder" },
          line("grouping:mine", { outline: true, keys: [{ kind: "field", field: "kind" }] }),
        ],
        tourBlocks
      );
      expect(producerOf(out, "grouping:live")).toMatchObject({ keys: [{ kind: "field", field: "kind" }] });
      expect(producerOf(out, `${TOUR_GROUPING_ID_PREFIX}folder`)).toMatchObject({ arrange: false, outline: false });
    });
  });

  it("is idempotent", () => {
    const once = migrateGroupingLines([line("grouping:a", { outline: true }), hideOf("grouping:a")], []);
    expect(migrateGroupingLines(once, [])).toBe(once);
  });
});
