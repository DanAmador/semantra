// @vitest-environment jsdom
// Scene-chrome R23: a frozen copy of the Group by is a read-only row in the Scene Queries Panel: its
// words, "kept for <n>", Use and Remove, and no switch (a copy draws nothing).
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FrozenGroupingLine } from "./FrozenGroupingLine";

import { setGroupMembersEffect } from "@/entities/query/command/groupEffects";
import { groupingQueries, setLiveGrouping, type GroupingQuery } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/liveGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";

const queries = () => useNamedQueryStore.getState().queries;
const copy = () => groupingQueries(queries()).find((line) => line.id !== LIVE_GROUPING_ID) as GroupingQuery;
const live = () => groupingQueries(queries()).find((line) => line.id === LIVE_GROUPING_ID)!;

/** A folder copy made the way the Groups tab makes one: the live line hides a Group. */
const folderCopyWithHide = () => {
  setLiveGrouping({ keys: [{ kind: "folder" }] });
  setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
  return copy();
};

beforeEach(() => {
  useNamedQueryStore.setState({ queries: [], status: {} });
  useSequenceStore.setState({ sequences: [] });
  __resetQueryHistoryForTest();
});

afterEach(() => cleanup());

describe("FrozenGroupingLine", () => {
  it("shows the words, what keeps it, and no switch", () => {
    render(<FrozenGroupingLine line={folderCopyWithHide()} />);
    const row = screen.getByTestId("grouping-line");
    expect(within(row).getByText("group by folder")).toBeTruthy();
    expect(within(row).getByText("kept for 1").getAttribute("title")).toContain("kept so what names its Groups keeps working");
    expect(screen.queryByRole("switch")).toBeNull();
    // Read-only: no key menu to change it with.
    expect(screen.queryByRole("button", { name: /Group by key/ })).toBeNull();
    expect(within(row).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Use group by folder as the Group by",
      "Remove group by folder",
    ]);
  });

  it("counts the queries and the Timelines that name it", () => {
    const kept = folderCopyWithHide();
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "docs", name: "docs" }, ["d"], "hide", true);
    useSequenceStore.setState({
      sequences: [{ id: "s", title: "T", blocks: [{ id: "b", enables: [kept.handle] }] }] as never,
    });
    render(<FrozenGroupingLine line={kept} />);
    expect(screen.getByText("kept for 3")).toBeTruthy();
  });

  it("a copy nothing names says so", () => {
    folderCopyWithHide();
    useNamedQueryStore.setState({ queries: queries().filter((query) => query.action !== "hide") });
    render(<FrozenGroupingLine line={copy()} />);
    expect(screen.getByText("kept, not used")).toBeTruthy();
  });

  it("Use sets the live Group by to its spec", () => {
    const kept = folderCopyWithHide();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    render(<FrozenGroupingLine line={kept} />);
    fireEvent.click(screen.getByRole("button", { name: "Use group by folder as the Group by" }));
    expect(live().producer.keys).toEqual([{ kind: "folder" }]);
    expect(live().enabled).not.toBe(false);
  });

  it("Remove takes the copy and its hide away in one undo step", async () => {
    const kept = folderCopyWithHide();
    __resetQueryHistoryForTest();
    render(<FrozenGroupingLine line={kept} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove group by folder" }));
    expect(queries().some((query) => query.id === kept.id)).toBe(false);
    expect(queries().some((query) => query.action === "hide")).toBe(false);
    await act(async () => {
      await undo();
    });
    expect(queries().some((query) => query.id === kept.id)).toBe(true);
    expect(queries().some((query) => query.action === "hide")).toBe(true);
  });
});
