import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  groupEffectQueryId,
  groupHideCommand,
  groupHideQueryId,
  groupHighlightCommand,
  isGroupHidden,
  isGroupHideQuery,
  isGroupTargetHidden,
  setGroupMembersEffect,
  type GroupTarget,
} from "./groupEffects";
import { foldGroupingKind, groupFoldQueryId } from "./groupFold";
import { groupingQueries, setLiveGrouping } from "./groupingCommands";
import { runQueryCommand } from "./runQueryCommand";

import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { LIVE_GROUPING_ID } from "@/entities/query/model/liveGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const queries = () => useNamedQueryStore.getState().queries;
const copyOf = () => groupingQueries(queries()).find((line) => line.id !== LIVE_GROUPING_ID)!;

beforeEach(() => {
  useNamedQueryStore.setState({ queries: [], status: {} });
  useSequenceStore.setState({ sequences: [] });
});

describe("hiding a Group's members (#122 Q2, scene-chrome R16)", () => {
  it("mints a user hide over the Group on a frozen copy of the live Group by, the same lever as H", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "src|services", name: "services" }, ["b", "a"], "hide", true);
    const copy = copyOf();
    const hide = queries().find((query) => query.id === groupHideQueryId(copy.id, "src|services"));
    expect(hide).toMatchObject({
      origin: "user",
      action: "hide",
      target: "nodes",
      parentId: copy.id,
      label: "Hidden: services",
      producer: { kind: "pipeline", source: { kind: "inGroup", grouping: copy.id, group: "src|services" }, effectors: [] },
    });
    // No stored query reads the live line: only the live line itself is named LIVE.
    expect(queries().some((query) => query.id !== LIVE_GROUPING_ID && JSON.stringify(query).includes(LIVE_GROUPING_ID))).toBe(false);
    expect(isGroupHideQuery(hide!)).toBe(true);
    // Derivation paints it like any hide: it is an action binding, nothing on the side.
    expect(selectActionBindings(queries()).some((binding) => binding.queryId === hide!.id && binding.action === "hide")).toBe(true);
    expect(isGroupHidden(queries(), live.id, "src|services")).toBe(true);
  });

  it("makes the copy and the hide in one write", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const writes = vi.fn();
    const stop = useNamedQueryStore.subscribe(writes);
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    stop();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("shows them again: the hide goes, and the copy with its last hide", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", false);
    expect(queries().some((query) => isGroupHideQuery(query))).toBe(false);
    expect(isGroupHidden(queries(), live.id, "docs")).toBe(false);
    expect(groupingQueries(queries())).toHaveLength(1);
  });

  it("showing one Group leaves another's hide, and the copy they share", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    setGroupMembersEffect(live.id, { id: "src", name: "src" }, ["a"], "hide", true);
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", false);
    expect(isGroupHidden(queries(), live.id, "src")).toBe(true);
    expect(groupingQueries(queries())).toHaveLength(2);
  });

  it("a hide the user switched off reads as shown, and hiding again turns it back on", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    const id = groupHideQueryId(copyOf().id, "docs");
    useNamedQueryStore.getState().setEnabled(id, false);
    expect(isGroupHidden(queries(), live.id, "docs")).toBe(false);
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d", "e"], "hide", true);
    expect(queries().find((query) => query.id === id)!.enabled).not.toBe(false);
    expect(isGroupHidden(queries(), live.id, "docs")).toBe(true);
  });

  it("hides nothing for a Group with no members", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "empty", name: "empty" }, [], "hide", true);
    expect(queries().some((query) => isGroupHideQuery(query))).toBe(false);
    expect(groupingQueries(queries())).toHaveLength(1);
  });

  it("hiding a hidden Group again writes nothing", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    const before = queries();
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    expect(queries()).toBe(before);
  });

  it("on a kept (frozen) line id acts on that line directly, with no new copy", () => {
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const kept = seedDrawnGrouping({ keys: [{ kind: "folder" }] }, { arrange: false, outline: false });
    setGroupMembersEffect(kept.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    expect(groupingQueries(queries())).toHaveLength(2);
    expect(queries().find((query) => query.id === groupHideQueryId(kept.id, "docs"))).toMatchObject({
      parentId: kept.id,
      producer: { source: { kind: "inGroup", grouping: kept.id, group: "docs" } },
    });
    expect(isGroupHidden(queries(), kept.id, "docs")).toBe(true);
  });

  it("a kept line goes with its last hide only when it holds no look of the Scene's own", () => {
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const arranging = seedDrawnGrouping({ keys: [{ kind: "folder" }] }, { arrange: true, outline: false });
    const plain = seedDrawnGrouping({ keys: [{ kind: "field", field: "language" }] }, { arrange: false, outline: false });
    for (const line of [arranging, plain]) {
      setGroupMembersEffect(line.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
      setGroupMembersEffect(line.id, { id: "docs", name: "docs" }, ["d"], "hide", false);
    }
    const ids = groupingQueries(queries()).map((line) => line.id);
    expect(ids).toContain(arranging.id);
    expect(ids).not.toContain(plain.id);
  });

  it("showing a Group on the live line opens its fold on the LIVE id, not the copy's (F06)", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    foldGroupingKind(live.id, "Part");
    const group: GroupTarget = { groupingQueryId: live.id, groupId: "g1", name: "Crank", memberIds: ["p1", "p2"], structural: true };
    // Folded, so it reads hidden; hide it, then show it.
    expect(isGroupTargetHidden(queries(), group)).toBe(true);
    await runQueryCommand(groupHideCommand(group, true));
    expect(groupingQueries(queries())).toHaveLength(2);
    await runQueryCommand(groupHideCommand(group, false));
    const fold = queries().find((query) => query.id === groupFoldQueryId(live.id))!;
    expect(fold.producer).toMatchObject({
      source: { kind: "and", sources: [{ kind: "byKind" }, { kind: "not", source: { kind: "byId", ids: ["p1", "p2"] } }] },
    });
    expect(queries().some((query) => query.id === groupFoldQueryId(copyOf()?.id ?? "none"))).toBe(false);
    expect(isGroupTargetHidden(queries(), group)).toBe(false);
  });

  it("a copy that its hide's removal leaves, but a Timeline Block still names, stays", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    useSequenceStore.setState({
      sequences: [{ id: "s", title: "T", blocks: [{ id: "b", enables: [copyOf().handle] }] }] as never,
    });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", false);
    expect(groupingQueries(queries())).toHaveLength(2);
  });

  it("does not sweep a copy nobody just stopped referencing", () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    seedDrawnGrouping({ keys: [{ kind: "field", field: "language" }] }, { arrange: false, outline: false });
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", true);
    setGroupMembersEffect(live.id, { id: "docs", name: "docs" }, ["d"], "hide", false);
    expect(groupingQueries(queries()).map((line) => line.id)).toContain(LIVE_GROUPING_ID);
    expect(groupingQueries(queries())).toHaveLength(2);
  });
});

describe("a Group's hide and highlight commands (#124: one Group, one Query, whichever surface)", () => {
  const folder = (lineId: string): GroupTarget => ({
    groupingQueryId: lineId,
    groupId: "folder:src|folder:src/services",
    name: "services",
    memberIds: ["s2", "s1"],
    structural: true,
  });

  it("hides a structural Group's members through its hide query, and shows them again", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group = folder(live.id);
    await runQueryCommand(groupHideCommand(group, true));
    expect(isGroupTargetHidden(queries(), group)).toBe(true);
    expect(queries().find((query) => query.id === groupHideQueryId(copyOf().id, group.groupId))?.producer).toMatchObject({
      source: { kind: "inGroup", grouping: copyOf().id, group: group.groupId },
    });
    await runQueryCommand(groupHideCommand(group, false));
    expect(isGroupTargetHidden(queries(), group)).toBe(false);
  });

  it("hides a category Group's members through a hide on a frozen copy (spec R16, CR3)", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const group: GroupTarget = { groupingQueryId: live.id, groupId: "c1", name: "Auth", memberIds: ["a"], structural: false };
    expect(groupHideCommand(group, true)).toMatchObject({ kind: "setMembersEffect", effect: "hide", on: true });
    await runQueryCommand(groupHideCommand(group, true));
    const copy = copyOf();
    expect(copy.producer).toMatchObject({ arrange: false, outline: false });
    expect(queries().find((q) => q.id === groupHideQueryId(copy.id, "c1"))).toMatchObject({
      action: "hide",
      parentId: copy.id,
      producer: { source: { kind: "inGroup", grouping: copy.id, group: "c1" } },
    });
    expect(isGroupTargetHidden(queries(), group)).toBe(true);
    // The live line keeps going: a new key leaves the hide on the copy, and moves neither.
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    expect(queries().some((q) => q.id === groupHideQueryId(copy.id, "c1"))).toBe(true);
    expect(groupingQueries(queries()).find((line) => line.id === copy.id)!.producer.keys).toEqual([
      { kind: "field", field: "community" },
    ]);
    expect(queries().find((q) => q.id === groupHideQueryId(copy.id, "c1"))!.producer).toMatchObject({
      source: { kind: "inGroup", grouping: copy.id, group: "c1" },
    });
    expect(isGroupTargetHidden(queries(), group)).toBe(false);
  });

  it("removes the copy with its last hide, in the same undo step", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group: GroupTarget = { groupingQueryId: live.id, groupId: "src", name: "src", memberIds: ["a", "b"], structural: true };
    await runQueryCommand(groupHideCommand(group, true));
    const writes = vi.fn();
    const stop = useNamedQueryStore.subscribe(writes);
    await runQueryCommand(groupHideCommand(group, false));
    stop();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(groupingQueries(queries())).toHaveLength(1);
  });

  it("hides and shows many Groups in one write (spec R17)", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const writes = vi.fn();
    const stop = useNamedQueryStore.subscribe(writes);
    await runQueryCommand({
      family: "grouping",
      kind: "setGroupsMembersEffect",
      id: live.id,
      groups: [
        { id: "src", name: "src", memberIds: ["a"], on: true },
        { id: "docs", name: "docs", memberIds: ["d"], on: true },
      ],
      effect: "hide",
    });
    stop();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(queries().filter((q) => q.action === "hide")).toHaveLength(2);
    expect(new Set(queries().filter((q) => q.action === "hide").map((q) => q.handle)).size).toBe(2);
  });

  it("shows one Group and hides the others in one write (F07), keeping the copy", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    await runQueryCommand({
      family: "grouping",
      kind: "setGroupsMembersEffect",
      id: live.id,
      groups: [
        { id: "src", name: "src", memberIds: ["a"], on: true },
        { id: "docs", name: "docs", memberIds: ["d"], on: true },
      ],
      effect: "hide",
    });
    const writes = vi.fn();
    const stop = useNamedQueryStore.subscribe(writes);
    await runQueryCommand({
      family: "grouping",
      kind: "setGroupsMembersEffect",
      id: live.id,
      groups: [
        { id: "src", name: "src", memberIds: ["a"], on: false },
        { id: "docs", name: "docs", memberIds: ["d"], on: true },
        { id: "lib", name: "lib", memberIds: ["l"], on: true },
      ],
      effect: "hide",
    });
    stop();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(isGroupHidden(queries(), live.id, "src")).toBe(false);
    expect(isGroupHidden(queries(), live.id, "docs")).toBe(true);
    expect(isGroupHidden(queries(), live.id, "lib")).toBe(true);
    expect(groupingQueries(queries())).toHaveLength(2);
  });

  // Final review F14: the write that shows the only hide also hides a new Group, so the copy keeps a
  // reference within the write. Built without this write's upserts, `after` would sweep it.
  it("shows the only hidden Group and hides a new one in one write, keeping the copy (F07)", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    await runQueryCommand({
      family: "grouping",
      kind: "setGroupsMembersEffect",
      id: live.id,
      groups: [{ id: "src", name: "src", memberIds: ["a"], on: true }],
      effect: "hide",
    });
    const copy = copyOf();
    await runQueryCommand({
      family: "grouping",
      kind: "setGroupsMembersEffect",
      id: live.id,
      groups: [
        { id: "src", name: "src", memberIds: ["a"], on: false },
        { id: "lib", name: "lib", memberIds: ["l"], on: true },
      ],
      effect: "hide",
    });
    expect(isGroupHidden(queries(), live.id, "src")).toBe(false);
    expect(isGroupHidden(queries(), live.id, "lib")).toBe(true);
    expect(groupingQueries(queries()).map((line) => line.id)).toEqual(expect.arrayContaining([LIVE_GROUPING_ID, copy.id]));
    expect(queries().find((q) => q.id === groupHideQueryId(copy.id, "lib"))).toBeDefined();
  });

  it("showing every Group in one write takes the copy with the last of them", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const groups = [
      { id: "src", name: "src", memberIds: ["a"] },
      { id: "docs", name: "docs", memberIds: ["d"] },
    ];
    await runQueryCommand({ family: "grouping", kind: "setGroupsMembersEffect", id: live.id, effect: "hide", groups: groups.map((g) => ({ ...g, on: true })) });
    await runQueryCommand({ family: "grouping", kind: "setGroupsMembersEffect", id: live.id, effect: "hide", groups: groups.map((g) => ({ ...g, on: false })) });
    expect(queries().filter((q) => q.action === "hide")).toHaveLength(0);
    expect(groupingQueries(queries())).toHaveLength(1);
  });

  it("highlights the Group's members through one user highlight query under a copy", async () => {
    const live = setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group = folder(live.id);
    await runQueryCommand(groupHighlightCommand(group));
    await runQueryCommand(groupHighlightCommand(group));
    const copy = copyOf();
    const highlights = queries().filter((query) => query.action === "highlight");
    expect(highlights).toHaveLength(1);
    expect(highlights[0]).toMatchObject({
      id: groupEffectQueryId("highlight", copy.id, group.groupId),
      origin: "user",
      label: "Highlighted: services",
      parentId: copy.id,
      producer: { kind: "pipeline", source: { kind: "inGroup", grouping: copy.id, group: group.groupId }, effectors: [] },
    });
    expect(selectActionBindings(queries()).some((binding) => binding.queryId === highlights[0]!.id && binding.action === "highlight")).toBe(true);
  });
});
