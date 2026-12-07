import { beforeEach, describe, expect, it } from "vitest";

import { removeLine } from "./queryLineCommands";

import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { groupHideQueryId, setGroupMembersEffect } from "@/entities/query/command/groupEffects";
import { groupingQueries, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/liveGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const queries = () => useNamedQueryStore.getState().queries;
const copies = () => groupingQueries(queries()).filter((line) => line.id !== LIVE_GROUPING_ID);

beforeEach(() => {
  useNamedQueryStore.setState({ queries: [], status: {} });
  useSequenceStore.setState({ sequences: [] });
});

describe("removing a query line cleans up the copies it was the last reference to (R22, CR6)", () => {
  it("removing the last hide of a Group removes the copy too", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
    const hide = queries().find((query) => query.action === "hide")!;
    removeLine(hide);
    expect(copies()).toHaveLength(0);
  });

  it("keeps the copy while another hide still names it", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "docs", name: "docs" }, ["d"], "hide", true);
    const copy = copies()[0]!;
    removeLine(queries().find((query) => query.id === groupHideQueryId(copy.id, "src"))!);
    expect(copies()).toHaveLength(1);
    expect(queries().filter((query) => query.action === "hide")).toHaveLength(1);
  });

  it("keeps a copy a Timeline Block still names", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
    useSequenceStore.setState({
      sequences: [{ id: "s", title: "T", blocks: [{ id: "b", enables: [copies()[0]!.handle] }] }] as never,
    });
    removeLine(queries().find((query) => query.action === "hide")!);
    expect(copies()).toHaveLength(1);
  });

  it("leaves a copy nobody just stopped referencing alone", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    seedDrawnGrouping({ keys: [{ kind: "field", field: "language" }] }, { arrange: false, outline: false });
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
    removeLine(queries().find((query) => query.action === "hide")!);
    // The folder copy went with its hide; the unrelated kept copy stays.
    expect(copies().map((line) => line.producer.keys[0])).toEqual([{ kind: "field", field: "language" }]);
  });

  it("removing a copy removes what was made from it, and nothing else", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
    removeLine(copies()[0]!);
    expect(copies()).toHaveLength(0);
    expect(queries().some((query) => query.action === "hide")).toBe(false);
    expect(queries().some((query) => query.id === LIVE_GROUPING_ID)).toBe(true);
  });
});
