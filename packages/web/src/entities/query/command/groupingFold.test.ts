// @vitest-environment jsdom
// How far a Grouping line folds its Groups into their hubs (`fold`) is kept with the line like its
// Group colours: it is saved with the Workspace, it is one undo step, and it goes when the keys do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { hydrateWorkspace, parseWorkspaceDocV1, serializeWorkspace } = await import(
  "@/entities/workspace/workspaceDoc"
);
const { __resetQueryHistoryForTest } = await import("@/features/interaction/state/queryHistoryStore");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const {
  applyGroupingToLive,
  freezeLiveGrouping,
  groupingQueries,
  liveGroupingLine,
  setFold,
  setGroupColor,
  setGroupingFlag,
  setLiveGrouping,
  setPaintNodes,
} = await import("./groupingCommands");
const { runQueryCommand } = await import("./runQueryCommand");

import { byKind } from "@/entities/query/model/derivedQuery";
import { groupingSpecKey, type GroupingKey } from "@/entities/query/model/grouping";
import { liveGroupingQuery, mintFrozenCopy } from "@/entities/query/model/liveGrouping";

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };

const line = (id: string) => groupingQueries(useNamedQueryStore.getState().queries).find((query) => query.id === id)!;

/** A frozen copy, as a Block names it, over these keys. */
const copyOf = (keys: GroupingKey[], extra: Record<string, unknown> = {}) => {
  const copy = mintFrozenCopy([], liveGroupingQuery({ keys }, new Set()), () => "grouping:copy");
  return { ...copy, producer: { ...copy.producer, ...extra } };
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
});

afterEach(() => {
  __resetQueryHistoryForTest();
});

describe("setFold", () => {
  it("records the fold on the line, normalized", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 2.7, open: ["b", "a", "a"], shut: ["b"] });
    expect(line(grouping.id).producer.fold).toEqual({ layer: 2, open: ["a"], shut: ["b"] });
  });

  it("drops the field, rather than set it to undefined, when nothing is folded", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 1 });
    setFold(grouping.id, null);
    expect("fold" in line(grouping.id).producer).toBe(false);

    setFold(grouping.id, { layer: 1 });
    setFold(grouping.id, { layer: 0, open: [], shut: [] });
    expect("fold" in line(grouping.id).producer).toBe(false);
  });

  it("changes nothing else: not the spec, the switches, the colours or the on/off state", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    setPaintNodes(grouping.id, true);
    const before = line(grouping.id);
    setFold(grouping.id, { layer: 1, shut: ["g"] });
    const { fold, ...rest } = line(grouping.id).producer;
    expect(fold).toEqual({ layer: 1, shut: ["g"] });
    expect(rest).toEqual(before.producer);
    expect(groupingSpecKey(line(grouping.id).producer)).toBe(groupingSpecKey(before.producer));
    expect(line(grouping.id).enabled).toBe(before.enabled);
    expect(line(grouping.id).label).toBe(before.label);
  });

  it("is one write, and none when the line already reads that way or is gone", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    setFold(grouping.id, null);
    setFold(grouping.id, { layer: 0 });
    expect(writes).not.toHaveBeenCalled();

    setFold(grouping.id, { layer: 1, open: ["b", "a"] });
    expect(writes).toHaveBeenCalledTimes(1);
    // The same fold spelled another way is the same fold.
    setFold(grouping.id, { layer: 1.2, open: ["a", "b", "a"] });
    setFold("grouping:missing", { layer: 3 });
    expect(writes).toHaveBeenCalledTimes(1);

    setFold(grouping.id, null);
    expect(writes).toHaveBeenCalledTimes(2);
    off();
  });

  it("leaves the line object alone when it writes nothing", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 1 });
    const set = line(grouping.id);
    setFold(grouping.id, { layer: 1 });
    expect(line(grouping.id)).toBe(set);
    setFold(grouping.id, { layer: 2 });
    expect(line(grouping.id)).not.toBe(set);
  });
});

describe("the setFold Grouping command", () => {
  it("runs through runQueryCommand and changes the live line's fold; the same call again writes nothing", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    const live = () => liveGroupingLine(useNamedQueryStore.getState().queries)!;
    expect(live().producer.fold).toBeUndefined();

    await runQueryCommand({ family: "grouping", kind: "setFold", id: grouping.id, fold: { layer: 1, open: ["a"] } });
    expect(live().producer.fold).toEqual({ layer: 1, open: ["a"] });

    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    await runQueryCommand({ family: "grouping", kind: "setFold", id: grouping.id, fold: { layer: 1, open: ["a"] } });
    expect(writes).not.toHaveBeenCalled();

    await runQueryCommand({ family: "grouping", kind: "setFold", id: grouping.id, fold: null });
    off();
    expect(writes).toHaveBeenCalledTimes(1);
    expect("fold" in live().producer).toBe(false);
  });
});

describe("a fold goes when the keys do", () => {
  it("setLiveGrouping drops the fold when the keys change, and keeps it while they do not", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 2, shut: ["g"] });

    // The same spec is no write at all.
    expect(setLiveGrouping({ keys: [folder] })).toBe(line(grouping.id));
    expect(line(grouping.id).producer.fold).toEqual({ layer: 2, shut: ["g"] });

    // The same spec with a switch to turn back on is a write that keeps the fold.
    setGroupingFlag(grouping.id, "arrange", false);
    setLiveGrouping({ keys: [folder] });
    expect(line(grouping.id).producer).toMatchObject({ arrange: true, fold: { layer: 2, shut: ["g"] } });

    setLiveGrouping({ keys: [community] });
    expect(line(grouping.id).producer.keys).toEqual([community]);
    expect("fold" in line(grouping.id).producer).toBe(false);
  });

  it("setLiveGrouping drops the fold when only the scope changes", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 1 });
    setLiveGrouping({ keys: [folder], scope: byKind("code") });
    expect("fold" in line(grouping.id).producer).toBe(false);
  });

  it("setLiveGrouping keeps the Group colours and Colour nodes the fold used to sit beside", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    setPaintNodes(grouping.id, true);
    setFold(grouping.id, { layer: 1 });
    setLiveGrouping({ keys: [community] });
    expect(line(grouping.id).producer).toMatchObject({ groupColors: { "folder:src": "#aa3366" }, paintNodes: true });
  });

  it("a Block visit that changes the keys does not keep the fold", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 2, open: ["a"] });
    applyGroupingToLive(copyOf([community]));
    expect(line(grouping.id).producer.keys).toEqual([community]);
    expect("fold" in line(grouping.id).producer).toBe(false);
  });

  it("a Block visit that keeps the keys keeps the fold, whatever else it changes", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 2, open: ["a"] });
    applyGroupingToLive(copyOf([folder], { groupColors: { "folder:src": "#112233" }, paintNodes: true }));
    expect(line(grouping.id).producer).toMatchObject({
      groupColors: { "folder:src": "#112233" },
      paintNodes: true,
      fold: { layer: 2, open: ["a"] },
    });
  });

  it("a Block visit that names the keys the line already reads, colours and all, writes nothing", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 1 });
    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    applyGroupingToLive(copyOf([folder]));
    off();
    expect(writes).not.toHaveBeenCalled();
    expect(line(grouping.id).producer.fold).toEqual({ layer: 1 });
  });

  it("a frozen copy of a folded line has no fold: a Block never carries one", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 2, open: ["a"], shut: ["b"] });
    const copy = freezeLiveGrouping()!;
    expect(copy.id).not.toBe(grouping.id);
    expect("fold" in copy.producer).toBe(false);
    expect(line(grouping.id).producer.fold).toEqual({ layer: 2, open: ["a"], shut: ["b"] });
  });
});

describe("a fold is saved with the Workspace", () => {
  it("round-trips through the scene serialiser", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 2, open: ["folder:b", "folder:a"], shut: ["folder:c"] });
    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    expect(line(grouping.id).producer.fold).toEqual({
      layer: 2,
      open: ["folder:a", "folder:b"],
      shut: ["folder:c"],
    });
  });

  it("writes no field for a line that is not folded", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setFold(grouping.id, { layer: 1 });
    setFold(grouping.id, null);
    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    expect("fold" in line(grouping.id).producer).toBe(false);
  });
});
