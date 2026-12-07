import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyGroupingToLive,
  freezeLiveGrouping,
  groupingFlagHolders,
  groupingQueries,
  liveGroupingLine,
  setGroupColor,
  setGroupingFlag,
  setLiveGrouping,
} from "./groupingCommands";
import { runQueryCommand } from "./runQueryCommand";

import { byKind } from "@/entities/query/model/derivedQuery";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID, TOUR_GROUPING_ID_PREFIX, isLiveGrouping, isTourGrouping } from "@/entities/query/model/groupingIds";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };

const lineFor = (id: string) => useNamedQueryStore.getState().queries.find((query) => query.id === id)!;
const producerOf = (id: string) => {
  const producer = lineFor(id).producer;
  if (producer.kind !== "grouping") throw new Error("not a Grouping");
  return producer;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
});

/** A drawn Grouping line that is not the live one, as a frozen copy is stored. */
const copyLine = (id: string, key: GroupingKey, flags: { arrange: boolean; outline: boolean }, enabled = true) =>
  useNamedQueryStore.getState().upsert({
    id,
    handle: id.replace(/\W/g, ""),
    label: `group by ${key.kind}`,
    origin: "user",
    ...(enabled ? {} : { enabled: false }),
    producer: { kind: "grouping", keys: [key], ...flags },
  });

describe("setLiveGrouping", () => {
  it("mints the one live Group by: a system line that arranges and outlines", () => {
    const line = setLiveGrouping({ keys: [folder, community], scope: byKind("code") });
    expect(line).toMatchObject({
      id: LIVE_GROUPING_ID,
      label: "group [kind = code] by folder then community",
      origin: "system",
      producer: {
        kind: "grouping",
        keys: [folder, community],
        scope: byKind("code"),
        arrange: true,
        outline: true,
      },
    });
    expect(lineFor(line.id).enabled).not.toBe(false);
    expect(isLiveGrouping(line)).toBe(true);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.id).toBe(LIVE_GROUPING_ID);
  });

  it("keeps ONE Grouping line however many times it is set", () => {
    setLiveGrouping({ keys: [folder] });
    setLiveGrouping({ keys: [folder] });
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const lines = groupingQueries(useNamedQueryStore.getState().queries);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      id: LIVE_GROUPING_ID,
      origin: "system",
      label: "group by communities",
      // The word a person reads changes; the stored key stays the algorithm's own name.
      producer: { keys: [{ kind: "algorithm", algorithm: "louvain" }], arrange: true, outline: true },
    });
    expect(lines[0]!.enabled).not.toBe(false);
  });

  it("turns the live line back on, with its switches, when it was off", () => {
    setLiveGrouping({ keys: [folder] });
    useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
    setLiveGrouping({ keys: [community] });
    expect(lineFor(LIVE_GROUPING_ID).enabled).not.toBe(false);
    expect(producerOf(LIVE_GROUPING_ID)).toMatchObject({ keys: [community], arrange: true, outline: true });
  });

  it("writes nothing when the spec is the live line's and it is on", () => {
    setLiveGrouping({ keys: [folder] });
    const before = useNamedQueryStore.getState().queries;
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    expect(useNamedQueryStore.getState().queries).toBe(before);
  });

  it("keeps the Groups' own colours across a key change and brings them back (CR11)", () => {
    setLiveGrouping({ keys: [folder] });
    setGroupColor(LIVE_GROUPING_ID, "src", "#ff0000");
    setLiveGrouping({ keys: [community] });
    expect(producerOf(LIVE_GROUPING_ID).groupColors).toEqual({ src: "#ff0000" });
    setLiveGrouping({ keys: [folder] });
    expect(producerOf(LIVE_GROUPING_ID).groupColors).toEqual({ src: "#ff0000" });
  });

  it("leaves a listed Grouping line as it is: no line is switched off any more", () => {
    copyLine("grouping:older", community, { arrange: false, outline: false });
    setLiveGrouping({ keys: [folder] });
    expect(lineFor("grouping:older").enabled).not.toBe(false);
    expect(producerOf("grouping:older")).toMatchObject({ arrange: false, outline: false });
    expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(2);
  });
});

describe("setGroupingFlag: at most one enabled Grouping holds each switch", () => {
  // An older Workspace's case: a kept line (a copy that still outlines, from before the live Group
  // by) holds a switch beside the live line. A copy made today never arranges or outlines.
  it("arranges by one line and outlines by another (#122 Q4)", () => {
    const folderLine = setLiveGrouping({ keys: [folder] });
    copyLine("grouping:community", community, { arrange: false, outline: true });
    const communityLine = lineFor("grouping:community");
    // The live line holds both switches; the copy holds Outline over it (the newer enable).
    setGroupingFlag(communityLine.id, "outline", true);
    setGroupingFlag(folderLine.id, "arrange", true);

    expect(lineFor(folderLine.id).enabled).not.toBe(false);
    expect(producerOf(folderLine.id)).toMatchObject({ arrange: true, outline: false });
    expect(producerOf(communityLine.id)).toMatchObject({ arrange: false, outline: true });
    const holders = groupingFlagHolders();
    expect(holders.arrange?.id).toBe(folderLine.id);
    expect(holders.outline?.id).toBe(communityLine.id);
  });

  it("turns a switch off on its own line only", () => {
    const line = setLiveGrouping({ keys: [folder] });
    setGroupingFlag(line.id, "outline", false);
    expect(producerOf(line.id)).toMatchObject({ arrange: true, outline: false });
    expect(lineFor(line.id).enabled).not.toBe(false);
    expect(groupingFlagHolders().outline).toBeUndefined();
  });

  it("ignores an id that is not a Grouping", () => {
    useNamedQueryStore.getState().upsert({
      id: "p",
      handle: "p",
      producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
    });
    setGroupingFlag("p", "arrange", true);
    expect(lineFor("p").producer.kind).toBe("pipeline");
  });
});

describe("runQueryCommand routes the grouping family", () => {
  it("sets the live Group by and flips a switch", async () => {
    await runQueryCommand({ family: "grouping", kind: "add", spec: { keys: [folder] } });
    const [line] = groupingQueries(useNamedQueryStore.getState().queries);
    expect(line?.id).toBe(LIVE_GROUPING_ID);
    expect(line?.label).toBe("group by folder");
    await runQueryCommand({ family: "grouping", kind: "setFlag", id: line!.id, flag: "arrange", on: false });
    expect(producerOf(line!.id).arrange).toBe(false);
  });
});

describe("freezeLiveGrouping (a Block's copy of the Group by)", () => {
  it("is null while no Group by exists", () => {
    expect(freezeLiveGrouping()).toBeNull();
    expect(useNamedQueryStore.getState().queries).toHaveLength(0);
  });

  it("is null while the Group by is off, and writes nothing", () => {
    setLiveGrouping({ keys: [folder] });
    useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
    const before = useNamedQueryStore.getState().queries;
    expect(freezeLiveGrouping()).toBeNull();
    expect(useNamedQueryStore.getState().queries).toBe(before);
  });

  it("mints the live line's copy: a user line with its keys, that draws nothing", () => {
    setLiveGrouping({ keys: [folder, community], scope: byKind("code") });
    useNamedQueryStore.getState().upsert({
      ...lineFor(LIVE_GROUPING_ID),
      producer: { ...producerOf(LIVE_GROUPING_ID), groupColors: { "folder:src": "#aabbcc" }, paintNodes: true },
    });
    const copy = freezeLiveGrouping()!;
    expect(copy).toMatchObject({
      origin: "user",
      producer: {
        kind: "grouping",
        keys: [folder, community],
        scope: byKind("code"),
        groupColors: { "folder:src": "#aabbcc" },
        paintNodes: true,
        arrange: false,
        outline: false,
      },
    });
    expect(copy.id).not.toBe(LIVE_GROUPING_ID);
    expect(lineFor(copy.id)).toEqual(copy);
  });

  it("mints with one upsert, and a second call reuses the copy without writing", () => {
    setLiveGrouping({ keys: [folder] });
    const before = useNamedQueryStore.getState().queries.length;
    const first = freezeLiveGrouping()!;
    expect(useNamedQueryStore.getState().queries).toHaveLength(before + 1);
    const after = useNamedQueryStore.getState().queries;
    const second = freezeLiveGrouping()!;
    expect(second.id).toBe(first.id);
    expect(useNamedQueryStore.getState().queries).toBe(after);
  });

  it("refreshes a reused copy's Group colours and Colour nodes from the live line, in one write (F3)", () => {
    setLiveGrouping({ keys: [folder] });
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#111111");
    const first = freezeLiveGrouping()!;
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#222222");
    setGroupColor(LIVE_GROUPING_ID, "folder:docs", "#333333");
    useNamedQueryStore.getState().upsert({
      ...lineFor(LIVE_GROUPING_ID),
      producer: { ...producerOf(LIVE_GROUPING_ID), paintNodes: true },
    });
    const writes = vi.fn();
    const unsubscribe = useNamedQueryStore.subscribe(writes);
    const second = freezeLiveGrouping()!;
    unsubscribe();
    expect(second.id).toBe(first.id);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(producerOf(first.id)).toMatchObject({
      groupColors: { "folder:src": "#222222", "folder:docs": "#333333" },
      paintNodes: true,
      arrange: false,
      outline: false,
    });
  });

  it("never reuses a demo tour line as the person's copy, even with the live line's spec", () => {
    setLiveGrouping({ keys: [folder] });
    copyLine(`${TOUR_GROUPING_ID_PREFIX}folder`, folder, { arrange: false, outline: false }, false);
    const copy = freezeLiveGrouping()!;
    expect(isTourGrouping(copy)).toBe(false);
    expect(lineFor(`${TOUR_GROUPING_ID_PREFIX}folder`).producer).toMatchObject({ keys: [folder] });
  });

  it("mints a new copy when the live spec moves on", () => {
    setLiveGrouping({ keys: [folder] });
    const first = freezeLiveGrouping()!;
    setLiveGrouping({ keys: [community] });
    const second = freezeLiveGrouping()!;
    expect(second.id).not.toBe(first.id);
    expect(second.handle).not.toBe(first.handle);
  });
});

describe("applyGroupingToLive (visiting a Block that names a copy)", () => {
  it("sets the live line's keys, scope, colours and Colour nodes, switched on, leaving Arrange and Outline", () => {
    setLiveGrouping({ keys: [folder] });
    setGroupingFlag(LIVE_GROUPING_ID, "outline", false);
    useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
    copyLine("grouping:copy", community, { arrange: false, outline: false });
    const copy = {
      ...lineFor("grouping:copy"),
      producer: {
        ...producerOf("grouping:copy"),
        scope: byKind("code"),
        groupColors: { "community:1": "#112233" },
        paintNodes: true,
      },
    };
    applyGroupingToLive(copy as never);
    const live = lineFor(LIVE_GROUPING_ID);
    expect(live.enabled).not.toBe(false);
    expect(live.label).toBe("group [kind = code] by community");
    expect(producerOf(LIVE_GROUPING_ID)).toMatchObject({
      keys: [community],
      scope: byKind("code"),
      groupColors: { "community:1": "#112233" },
      paintNodes: true,
      arrange: true,
      outline: false,
    });
  });

  it("drops the scope and Colour nodes the copy does not have, and keeps the live line's Group colours", () => {
    setLiveGrouping({ keys: [folder], scope: byKind("code") });
    useNamedQueryStore.getState().upsert({
      ...lineFor(LIVE_GROUPING_ID),
      producer: { ...producerOf(LIVE_GROUPING_ID), groupColors: { a: "#000000" }, paintNodes: true },
    });
    copyLine("grouping:copy", community, { arrange: false, outline: false });
    applyGroupingToLive(lineFor("grouping:copy") as never);
    const producer = producerOf(LIVE_GROUPING_ID);
    expect(producer.keys).toEqual([community]);
    expect(producer).not.toHaveProperty("scope");
    expect(producer.groupColors).toEqual({ a: "#000000" });
    expect(producer).not.toHaveProperty("paintNodes");
  });

  it("merges colours: the copy's win for the Groups it names, the live line keeps every other Group's", () => {
    setLiveGrouping({ keys: [community] });
    setGroupColor(LIVE_GROUPING_ID, "community:1", "#aaaaaa");
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#bbbbbb");
    copyLine("grouping:copy", community, { arrange: false, outline: false });
    useNamedQueryStore.getState().upsert({
      ...lineFor("grouping:copy"),
      producer: { ...producerOf("grouping:copy"), groupColors: { "community:1": "#123456" } },
    });
    applyGroupingToLive(lineFor("grouping:copy") as never);
    expect(producerOf(LIVE_GROUPING_ID).groupColors).toEqual({ "community:1": "#123456", "folder:src": "#bbbbbb" });
  });

  it("a recolour after a hide, Capture, a recolour, then the visit: the colours are the Capture's (F3)", () => {
    setLiveGrouping({ keys: [folder] });
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#111111");
    freezeLiveGrouping(); // the hide's copy, today's colours
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#222222");
    const captured = freezeLiveGrouping()!; // Capture reuses it
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#333333");
    applyGroupingToLive(lineFor(captured.id) as never);
    expect(producerOf(LIVE_GROUPING_ID).groupColors).toEqual({ "folder:src": "#222222" });
  });

  it("creates the live line when it is absent, arranging and outlining (F15)", () => {
    copyLine("grouping:copy", folder, { arrange: false, outline: false });
    applyGroupingToLive(lineFor("grouping:copy") as never);
    expect(lineFor(LIVE_GROUPING_ID)).toMatchObject({
      origin: "system",
      producer: { kind: "grouping", keys: [folder], arrange: true, outline: true },
    });
    expect(lineFor(LIVE_GROUPING_ID).enabled).not.toBe(false);
  });

  it("never touches the copy", () => {
    copyLine("grouping:copy", folder, { arrange: false, outline: false });
    const before = lineFor("grouping:copy");
    applyGroupingToLive(before as never);
    expect(lineFor("grouping:copy")).toBe(before);
  });

  it("writes nothing when the live line already reads the copy", () => {
    setLiveGrouping({ keys: [folder] });
    copyLine("grouping:copy", folder, { arrange: false, outline: false });
    const before = useNamedQueryStore.getState().queries;
    applyGroupingToLive(lineFor("grouping:copy") as never);
    expect(useNamedQueryStore.getState().queries).toBe(before);
  });
});
