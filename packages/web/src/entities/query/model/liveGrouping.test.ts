import { describe, expect, it } from "vitest";

import { byId, inGroup, pathThrough, type Effector, type Source } from "./derivedQuery";
import {
  LIVE_GROUPING_HANDLE,
  LIVE_GROUPING_ID,
  blockGroupingRefs,
  freezeLiveReferences,
  frozenCopyFor,
  groupingRefsOf,
  handleBase,
  isFrozenCopy,
  isGroupingQuery,
  isLiveGrouping,
  liveGroupingQuery,
  mintFrozenCopy,
  rewriteGroupingRefs,
  withoutUnreferencedCopies,
  type GroupingQuery,
} from "./liveGrouping";
import { resultIdForNamedQuery, type NamedQuery } from "./namedQuery";

const folder = { kind: "folder" } as const;
const live = liveGroupingQuery({ keys: [folder] }, new Set());
let n = 0;
const makeId = () => `grouping:copy-${++n}`;

const pipeline = (id: string, source: Source, effectors: Effector[] = []): NamedQuery => ({
  id,
  handle: id,
  producer: { kind: "pipeline", source, effectors },
});
const hide = (lineId: string, group: string): NamedQuery => ({
  id: `group-hide:${lineId}:${group}`,
  handle: `hidden${group}`,
  origin: "user",
  action: "hide",
  target: "nodes",
  parentId: lineId,
  producer: { kind: "pipeline", source: inGroup(lineId, group), effectors: [] },
});
/** A Group effect that names its line only by `parentId` and id: its Source reads no Group. */
const parentOnlyEffect = (effect: "hide" | "highlight", lineId: string): NamedQuery => ({
  id: `group-${effect}:${lineId}:src`,
  handle: `${effect}src`,
  origin: "user",
  action: effect,
  parentId: lineId,
  producer: { kind: "pipeline", source: byId(["a"]), effectors: [] },
});
const refs = (query: NamedQuery, lines: readonly GroupingQuery[] = [live]) => [...groupingRefsOf(query, lines)];
const blocks = (...handles: string[]) => [{ id: "s", title: "T", blocks: [{ id: "b", enables: handles }] }];

describe("the live Group by (spec R21)", () => {
  it("is one system Grouping line that arranges and outlines", () => {
    expect(live).toMatchObject({
      id: LIVE_GROUPING_ID,
      handle: LIVE_GROUPING_HANDLE,
      label: "group by folder",
      origin: "system",
      producer: { kind: "grouping", keys: [folder], arrange: true, outline: true },
    });
    expect(isLiveGrouping(live)).toBe(true);
    expect(isGroupingQuery(live)).toBe(true);
    expect(isFrozenCopy(live)).toBe(false);
  });

  it("keeps the scope", () => {
    const scope = { kind: "byKind", nodeKind: "part" } as const;
    expect(liveGroupingQuery({ keys: [folder], scope }, new Set()).producer).toMatchObject({ scope });
  });

  it("takes a unique handle when groupby is taken", () => {
    expect(liveGroupingQuery({ keys: [folder] }, new Set(["groupby"])).handle).toBe("groupby2");
  });

  it("names a handle from its keys, as the Grouping commands do", () => {
    expect(handleBase({ keys: [folder, { kind: "algorithm", algorithm: "louvain" }] })).toBe("groupfoldercommunities");
  });
});

describe("references (spec R22)", () => {
  it("finds inGroup Sources, nested under not, and and effectors", () => {
    const nested = pipeline("q", {
      kind: "and",
      sources: [byId(["a"]), { kind: "not", source: inGroup(LIVE_GROUPING_ID, "src") }],
    });
    expect(refs(nested)).toEqual([LIVE_GROUPING_ID]);
    const effector = pipeline("e", byId(["a"]), [{ kind: "or", source: inGroup(LIVE_GROUPING_ID, "src") }]);
    expect(refs(effector)).toEqual([LIVE_GROUPING_ID]);
  });

  it("finds a Group as a path stop", () => {
    const path = pipeline("p", pathThrough([byId(["a"]), inGroup(LIVE_GROUPING_ID, "src")]));
    expect(refs(path)).toEqual([LIVE_GROUPING_ID]);
  });

  it("finds an edge pattern's and a derive's Groups", () => {
    const pattern = pipeline("a", {
      kind: "edgePattern",
      from: inGroup(LIVE_GROUPING_ID, "src"),
      direction: "out",
      to: byId(["b"]),
    });
    const derive = pipeline("d", {
      kind: "derive",
      source: byId(["a"]),
      effectors: [{ kind: "and", source: inGroup(LIVE_GROUPING_ID, "src") }],
    });
    expect(refs(pattern)).toEqual([LIVE_GROUPING_ID]);
    expect(refs(derive)).toEqual([LIVE_GROUPING_ID]);
  });

  it("finds a byQueryResult on a line's result id, and ignores any other result", () => {
    const onLine = pipeline("q", { kind: "byQueryResult", queryId: resultIdForNamedQuery(live) });
    const elsewhere = pipeline("o", { kind: "byQueryResult", queryId: "named:other" });
    expect(refs(onLine)).toEqual([LIVE_GROUPING_ID]);
    expect(refs(elsewhere)).toEqual([]);
  });

  it("reads a compound's children", () => {
    const compound: NamedQuery = {
      id: "c",
      handle: "c",
      producer: { kind: "compound", op: "union", children: [pipeline("k", inGroup(LIVE_GROUPING_ID, "src"))] },
    };
    expect(refs(compound)).toEqual([LIVE_GROUPING_ID]);
  });

  it("names only the lines it is given", () => {
    expect(refs(pipeline("q", inGroup("grouping:gone", "src")))).toEqual([]);
    expect(refs(pipeline("q", inGroup(LIVE_GROUPING_ID, "src")), [])).toEqual([]);
  });

  it("reads a Group effect's parent, and no other query's", () => {
    expect(refs(hide(LIVE_GROUPING_ID, "src"))).toEqual([LIVE_GROUPING_ID]);
    const other = { ...pipeline("x", byId(["a"])), parentId: LIVE_GROUPING_ID };
    expect(refs(other)).toEqual([]);
  });

  it.each(["hide", "highlight"] as const)("reads a %s effect's parentId alone as a reference", (effect) => {
    expect(refs(parentOnlyEffect(effect, LIVE_GROUPING_ID))).toEqual([LIVE_GROUPING_ID]);
  });

  it("does not count a fold's parent", () => {
    const fold: NamedQuery = {
      id: `group-fold:${LIVE_GROUPING_ID}`,
      handle: "folded",
      parentId: LIVE_GROUPING_ID,
      action: "hide",
      producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "part" }, effectors: [] },
    };
    expect(groupingRefsOf(fold, [live]).size).toBe(0);
  });

  it("reads a Block's handles as references", () => {
    const copy = mintFrozenCopy([live], live, makeId);
    expect([...blockGroupingRefs(blocks(copy.handle, "unrelated"), [live, copy])]).toEqual([copy.id]);
    expect(blockGroupingRefs(blocks("unrelated"), [live, copy]).size).toBe(0);
  });
});

describe("frozen copies (spec R22)", () => {
  it("copies the keys, scope, colours and Colour nodes, and never draws", () => {
    const scope = { kind: "byKind", nodeKind: "part" } as const;
    const coloured = {
      ...live,
      producer: { ...live.producer, scope, groupColors: { src: "#112233" }, paintNodes: true, hiddenTerritories: ["a"] },
    } as GroupingQuery;
    const copy = mintFrozenCopy([coloured], coloured, makeId);
    expect(copy).toMatchObject({
      origin: "user",
      label: "group [kind = part] by folder",
      producer: {
        keys: [folder],
        scope,
        arrange: false,
        outline: false,
        groupColors: { src: "#112233" },
        paintNodes: true,
      },
    });
    expect(copy.producer.hiddenTerritories).toBeUndefined();
    expect(copy.id).not.toBe(LIVE_GROUPING_ID);
    expect(isFrozenCopy(copy)).toBe(true);
  });

  it("never carries the live line's fold: a Block names Groups, not how far the Scene is folded", () => {
    const folded = {
      ...live,
      producer: { ...live.producer, fold: { layer: 2, open: ["a"], shut: ["b"] } },
    } as GroupingQuery;
    const copy = mintFrozenCopy([folded], folded, makeId);
    expect("fold" in copy.producer).toBe(false);
    // The fold is not part of the spec either, so the copy still stands for the live line.
    expect(frozenCopyFor([folded, copy], folded)?.id).toBe(copy.id);
  });

  it("takes a handle no query holds", () => {
    const copy = mintFrozenCopy([live], live, makeId);
    expect(copy.handle).toBe("groupfolder");
    expect(mintFrozenCopy([live, copy], live, makeId).handle).toBe("groupfolder2");
  });

  it("is reused for the same spec", () => {
    const copy = mintFrozenCopy([live], live, makeId);
    expect(frozenCopyFor([live, copy], live)?.id).toBe(copy.id);
    const louvain = {
      ...live,
      producer: { ...live.producer, keys: [{ kind: "algorithm", algorithm: "louvain" }] },
    } as GroupingQuery;
    expect(frozenCopyFor([louvain, copy], louvain)).toBeUndefined();
  });

  it("rewrites a stored reference to the live line onto a copy, minting it once", () => {
    const first = freezeLiveReferences([live], hide(LIVE_GROUPING_ID, "src"), makeId);
    expect(first.copy).toBeDefined();
    expect(first.query).toMatchObject({
      parentId: first.copy!.id,
      producer: { source: { kind: "inGroup", grouping: first.copy!.id, group: "src" } },
    });
    const second = freezeLiveReferences([live, first.copy!, first.query], hide(LIVE_GROUPING_ID, "docs"), makeId);
    expect(second.copy).toBeUndefined();
    expect(second.query).toMatchObject({ producer: { source: { grouping: first.copy!.id } } });
  });

  it("leaves the live line itself and a query with no reference alone", () => {
    expect(freezeLiveReferences([], live, makeId)).toEqual({ query: live });
    const plain = pipeline("p", byId(["a"]));
    expect(freezeLiveReferences([live], plain, makeId)).toEqual({ query: plain });
    expect(freezeLiveReferences([], hide(LIVE_GROUPING_ID, "src"), makeId).copy).toBeUndefined();
  });

  describe("rewriteGroupingRefs", () => {
    const to = mintFrozenCopy([live], live, () => "grouping:to");
    const toResult = resultIdForNamedQuery(to);

    it("rewrites inGroup, byQueryResult and parentId through every Source shape", () => {
      const query: NamedQuery = {
        ...pipeline(
          "q",
          {
            kind: "or",
            sources: [
              { kind: "byQueryResult", queryId: resultIdForNamedQuery(live) },
              pathThrough([byId(["a"]), inGroup(LIVE_GROUPING_ID, "src")]),
              { kind: "edgePattern", from: inGroup(LIVE_GROUPING_ID, "g"), direction: "out" },
            ],
          },
          [{ kind: "not", source: inGroup(LIVE_GROUPING_ID, "h") }]
        ),
        parentId: LIVE_GROUPING_ID,
      };
      const out = rewriteGroupingRefs(query, LIVE_GROUPING_ID, to);
      expect(JSON.stringify(out)).not.toContain(LIVE_GROUPING_ID);
      expect(JSON.stringify(out)).toContain(toResult);
      expect(out.parentId).toBe("grouping:to");
      expect(refs(out, [live, to])).toEqual(["grouping:to"]);
    });

    it("rewrites a derive's own source and effectors", () => {
      const query = pipeline("d", {
        kind: "derive",
        source: inGroup(LIVE_GROUPING_ID, "src"),
        effectors: [{ kind: "and", source: inGroup(LIVE_GROUPING_ID, "h") }],
      });
      const out = rewriteGroupingRefs(query, LIVE_GROUPING_ID, to);
      expect(JSON.stringify(out)).not.toContain(LIVE_GROUPING_ID);
      expect(out.producer).toMatchObject({
        source: { source: { grouping: "grouping:to" }, effectors: [{ source: { grouping: "grouping:to" } }] },
      });
    });

    it("rewrites an edge pattern's `to`", () => {
      const query = pipeline("e", {
        kind: "edgePattern",
        from: byId(["a"]),
        direction: "out",
        to: inGroup(LIVE_GROUPING_ID, "src"),
      });
      expect(rewriteGroupingRefs(query, LIVE_GROUPING_ID, to).producer).toMatchObject({
        source: { from: { ids: ["a"] }, to: { grouping: "grouping:to" } },
      });
    });

    it("leaves another parent and another line's Groups alone", () => {
      const query = { ...pipeline("q", inGroup("grouping:other", "x")), parentId: "grouping:other" };
      expect(rewriteGroupingRefs(query, LIVE_GROUPING_ID, to)).toEqual(query);
    });

    it("rewrites a compound's children", () => {
      const compound: NamedQuery = {
        id: "c",
        handle: "c",
        producer: { kind: "compound", op: "union", children: [pipeline("k", inGroup(LIVE_GROUPING_ID, "src"))] },
      };
      expect(JSON.stringify(rewriteGroupingRefs(compound, LIVE_GROUPING_ID, to))).not.toContain(LIVE_GROUPING_ID);
    });
  });

  it("drops a copy nothing references, and keeps one a query or a Block references", () => {
    const copy = mintFrozenCopy([live], live, makeId);
    const ids = new Set([copy.id]);
    expect(withoutUnreferencedCopies([live, copy], [], ids)).toEqual([live]);
    const hidden = hide(copy.id, "src");
    expect(withoutUnreferencedCopies([live, copy, hidden], [], ids)).toHaveLength(3);
    expect(withoutUnreferencedCopies([live, copy], blocks(copy.handle), ids)).toHaveLength(2);
  });

  it("keeps a copy referenced only by a Group effect's parentId", () => {
    const copy = mintFrozenCopy([live], live, makeId);
    for (const effect of ["hide", "highlight"] as const) {
      const queries = [live, copy, parentOnlyEffect(effect, copy.id)];
      expect(withoutUnreferencedCopies(queries, [], new Set([copy.id]))).toHaveLength(3);
    }
  });

  it("sweeps only the copies that just lost a reference, and never the live line", () => {
    const lost = mintFrozenCopy([live], live, makeId);
    const unrelated = mintFrozenCopy([live, lost], live, makeId);
    const swept = withoutUnreferencedCopies([live, lost, unrelated], [], new Set([lost.id, LIVE_GROUPING_ID]));
    expect(swept.map((query) => query.id)).toEqual([LIVE_GROUPING_ID, unrelated.id]);
  });

  it("keeps a copy that still arranges or outlines: it holds the Scene's look", () => {
    const copy = mintFrozenCopy([live], live, makeId);
    for (const flag of ["arrange", "outline"] as const) {
      const holding: GroupingQuery = { ...copy, producer: { ...copy.producer, [flag]: true } };
      expect(withoutUnreferencedCopies([live, holding], [], new Set([copy.id]))).toHaveLength(2);
    }
  });
});
