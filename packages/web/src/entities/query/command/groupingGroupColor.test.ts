// @vitest-environment jsdom
// #213: a Group's colour, changed in the Filters, is kept with the Grouping line (`groupColors`),
// so undo, a saved Scene, a share link and a Block carry it, like the line's hidden territories.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { hydrateWorkspace, parseWorkspaceDocV1, serializeWorkspace } = await import(
  "@/entities/workspace/workspaceDoc"
);
const { __resetQueryHistoryForTest, redo, undo } = await import("@/features/interaction/state/queryHistoryStore");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { setLiveGrouping, groupingQueries, setGroupColor, setGroupTerritoryHidden, setPaintNodes } = await import("./groupingCommands");
const { runQueryCommand } = await import("./runQueryCommand");

import { groupingSpecKey, type GroupingKey } from "@/entities/query/model/grouping";

const folder: GroupingKey = { kind: "folder" };

const line = (id: string) => groupingQueries(useNamedQueryStore.getState().queries).find((query) => query.id === id)!;

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
});

afterEach(() => {
  __resetQueryHistoryForTest();
});

describe("setGroupColor", () => {
  it("records each Group's colour on the line, lower case, and drops the field when none are left", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setGroupColor(grouping.id, "folder:src", "#AA3366");
    setGroupColor(grouping.id, "folder:docs", "#123456");
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:src": "#aa3366", "folder:docs": "#123456" });

    setGroupColor(grouping.id, "folder:src", null);
    setGroupColor(grouping.id, "folder:docs", null);
    expect("groupColors" in line(grouping.id).producer).toBe(false);
  });

  it("changes nothing else: not the spec, the switches or the on/off state", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    const before = line(grouping.id);
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    const after = line(grouping.id);
    expect(groupingSpecKey(after.producer)).toBe(groupingSpecKey(before.producer));
    expect(after.producer).toMatchObject({ arrange: true, outline: true, enabledSeq: before.producer.enabledSeq });
    expect(after.enabled).toBe(before.enabled);
  });

  it("is one write, and none when nothing changes, the colour is not #rrggbb, or the line is gone", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    setGroupColor(grouping.id, "folder:src", "#AA3366");
    setGroupColor(grouping.id, "folder:docs", null);
    setGroupColor(grouping.id, "folder:src", "red");
    setGroupColor("grouping:missing", "folder:src", "#aa3366");
    off();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("runs as a Grouping command and is an undo step: undo and redo carry the pick", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    await settle();
    await runQueryCommand({ family: "grouping", kind: "setGroupColor", id: grouping.id, groupId: "folder:src", color: "#aa3366" });
    await settle();
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:src": "#aa3366" });

    await undo();
    expect("groupColors" in line(grouping.id).producer).toBe(false);
    await redo();
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:src": "#aa3366" });
  });

  it("undoes and redoes 'Back to default' (the colour returns, then goes again)", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    await settle();
    await runQueryCommand({ family: "grouping", kind: "setGroupColor", id: grouping.id, groupId: "folder:src", color: null });
    await settle();
    expect("groupColors" in line(grouping.id).producer).toBe(false);

    await undo();
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:src": "#aa3366" });
    await redo();
    expect("groupColors" in line(grouping.id).producer).toBe(false);
  });

  it("undoing a pick restores only the colours, not the switches, Colour nodes or hidden territories", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setGroupColor(grouping.id, "folder:docs", "#112233");
    await settle();
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    await settle();
    setPaintNodes(grouping.id, true);
    setGroupTerritoryHidden(grouping.id, "folder:docs", true);
    useNamedQueryStore.getState().upsert({
      ...line(grouping.id),
      producer: { ...line(grouping.id).producer, arrange: false },
    });
    await settle();

    // The pick's own step is below the paint step; undo the paint step, then the pick.
    await undo();
    expect(line(grouping.id).producer.paintNodes).toBeUndefined();
    await undo();
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:docs": "#112233" });
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["folder:docs"]);
    expect(line(grouping.id).producer.arrange).toBe(false);
    await redo();
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:docs": "#112233", "folder:src": "#aa3366" });
  });

  it("round-trips through the scene serialiser", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setGroupColor(grouping.id, "folder:src", "#aa3366");
    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();

    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    expect(line(grouping.id).producer.groupColors).toEqual({ "folder:src": "#aa3366" });
  });
});

describe("setPaintNodes", () => {
  it("records the switch on the line, and changes nothing else", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    const before = line(grouping.id);
    setPaintNodes(grouping.id, true);
    const after = line(grouping.id);
    expect(after.producer.paintNodes).toBe(true);
    expect(groupingSpecKey(after.producer)).toBe(groupingSpecKey(before.producer));
    expect(after.producer).toMatchObject({ arrange: true, outline: true, enabledSeq: before.producer.enabledSeq });
    expect(after.enabled).toBe(before.enabled);
    setPaintNodes(grouping.id, false);
    expect(line(grouping.id).producer.paintNodes).toBe(false);
  });

  it("is one write, and none when nothing changes or the line is gone", () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    setPaintNodes(grouping.id, true);
    setPaintNodes(grouping.id, true);
    setPaintNodes("grouping:missing", true);
    off();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("reads a queries line's absent field as on, so turning it off is a write and on is not", () => {
    const grouping = setLiveGrouping({ keys: [{ kind: "queries" }] });
    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    setPaintNodes(grouping.id, true);
    expect(writes).not.toHaveBeenCalled();
    setPaintNodes(grouping.id, false);
    off();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(line(grouping.id).producer.paintNodes).toBe(false);
  });

  it("runs as a Grouping command and is one undo step", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    await settle();
    await runQueryCommand({ family: "grouping", kind: "setPaintNodes", id: grouping.id, on: true });
    await settle();
    expect(line(grouping.id).producer.paintNodes).toBe(true);
    await undo();
    expect(line(grouping.id).producer.paintNodes).toBeUndefined();
    await redo();
    expect(line(grouping.id).producer.paintNodes).toBe(true);
  });

  it("round-trips through the scene serialiser", async () => {
    const grouping = setLiveGrouping({ keys: [folder] });
    setPaintNodes(grouping.id, true);
    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    expect(line(grouping.id).producer.paintNodes).toBe(true);
  });
});
