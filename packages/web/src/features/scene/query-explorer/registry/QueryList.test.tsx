// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


import { useQueryDeletionStore } from "./queryDeletionStore";
import { QueryRegistry } from "./QueryList";

import { setGroupMembersEffect } from "@/entities/query/command/groupEffects";
import { groupingQueries, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";

const queryA: NamedQuery = { id: "q-a", handle: "a", label: "People", role: "structural", producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "Person" }, effectors: [] } };
const queryB: NamedQuery = { id: "q-b", handle: "b", label: "Organizations", role: "structural", parentId: "q-a", producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "Organization" }, effectors: [] } };
const queryC: NamedQuery = { id: "q-c", handle: "c", label: "Places", role: "structural", producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "Place" }, effectors: [] } };

describe("QueryRegistry flat logical list", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().setAll([queryA, queryB, queryC]);
    useQueryDeletionStore.getState().clear();
    useCommandPaletteStore.getState().close();
  });
  afterEach(cleanup);

  it("renders a dependent exactly once as a peer row, never as a nested query row", () => {
    render(<QueryRegistry />);

    expect(screen.getByText("3 queries")).toBeTruthy();
    expect(document.querySelectorAll('[data-query-row-id="q-a"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-query-row-id="q-b"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-query-row-id="q-c"]')).toHaveLength(1);
    expect(document.querySelector('[data-query-row-id="q-b"]')?.parentElement?.className).toContain("space-y-0.5");
  });

  it("filters peer rows without changing the registry's logical count or layout contract", () => {
    render(<QueryRegistry />);
    fireEvent.change(screen.getByRole("textbox", { name: /filter queries/i }), { target: { value: "organization" } });

    expect(screen.getByText("1 query")).toBeTruthy();
    expect(document.querySelectorAll("[data-query-row-id]")).toHaveLength(1);
    expect(document.querySelector('[data-query-row-id="q-b"]')).toBeTruthy();
  });

  it("hands an unmatched filter to the palette without authoring from the panel", () => {
    render(<QueryRegistry />);
    const filter = screen.getByRole("textbox", { name: /filter queries/i });
    fireEvent.change(filter, { target: { value: "space exploration" } });
    fireEvent.keyDown(filter, { key: "Enter" });

    expect(useCommandPaletteStore.getState()).toMatchObject({ isOpen: true, query: "space exploration" });
    expect(screen.queryByRole("button", { name: /new query|new selection/i })).toBeNull();
  });

  it("keeps deletion recovery out of the registry UI", () => {
    useQueryDeletionStore.getState().remember({ entries: [{ query: queryA }], statuses: {} });
    render(<QueryRegistry />);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("opens a toggleable same-query result pane on row click", () => {
    vi.useFakeTimers();
    render(<QueryRegistry />);
    fireEvent.click(screen.getByRole("button", { name: /edit people/i }));
    act(() => vi.advanceTimersByTime(180));
    expect(document.querySelector('[data-query-inspector-id="q-a"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close query result" }));
    expect(document.querySelector('[data-query-inspector-id="q-a"]')).toBeFalsy();
    vi.useRealTimers();
  });

  it("switches the result pane when another query is clicked", () => {
    vi.useFakeTimers();
    render(<QueryRegistry />);
    fireEvent.click(screen.getByRole("button", { name: /edit people/i }));
    act(() => vi.advanceTimersByTime(180));
    fireEvent.click(screen.getByRole("button", { name: /edit organizations/i }));
    act(() => vi.advanceTimersByTime(180));
    expect(document.querySelector('[data-query-inspector-id="q-a"]')).toBeFalsy();
    expect(document.querySelector('[data-query-inspector-id="q-b"]')).toBeTruthy();
    vi.useRealTimers();
  });
});

// Ticket 072: Scene Queries is everyone's Panel. A frozen copy of the Group by (`FrozenGroupingLine`)
// is a row of its own here with what keeps it, Use and Remove, and the Panel's
// words are for people: the Scene's own queries sit behind a plainly named filter, never "system".
describe("QueryRegistry for people (ticket 072)", () => {
  /** A folder copy made the way the Groups tab makes one: the live line hides a Group. */
  const folderCopyWithHide = () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    setGroupMembersEffect(LIVE_GROUPING_ID, { id: "src", name: "src" }, ["a"], "hide", true);
    return groupingQueries(useNamedQueryStore.getState().queries).find((line) => line.id !== LIVE_GROUPING_ID)!;
  };

  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
    useSequenceStore.setState({ sequences: [] });
    useCommandPaletteStore.getState().close();
  });
  afterEach(cleanup);

  it("lists a frozen Group by copy as its own row, with what keeps it, Use and Remove, and no switch", () => {
    const copy = folderCopyWithHide();
    render(<QueryRegistry />);
    const row = document.querySelector(`[data-testid="grouping-line"][data-query-id="${copy.id}"]`) as HTMLElement | null;
    expect(row).not.toBeNull();
    expect(within(row!).getByText("group by folder")).toBeTruthy();
    expect(within(row!).getByText("kept for 1")).toBeTruthy();
    expect(within(row!).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Use group by folder as the Group by",
      "Remove group by folder",
    ]);
    // In the Panel's own palette.
    expect(row!.className).toContain("slate");
    // Not an ordinary row with a switch: a copy draws nothing.
    expect(document.querySelector(`[data-query-row-id="${copy.id}"]`)).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Enable|Disable|Turn on|Turn off) group by folder$/ })).toBeNull();
  });

  it("removes a copy and what was made from it from its row, as the bar does", () => {
    const copy = folderCopyWithHide();
    render(<QueryRegistry />);
    fireEvent.click(screen.getByRole("button", { name: "Remove group by folder" }));
    const ids = useNamedQueryStore.getState().queries.map((query) => query.id);
    expect(ids).not.toContain(copy.id);
    expect(ids.some((id) => id.startsWith("group-hide:"))).toBe(false);
    expect(ids).toContain(LIVE_GROUPING_ID);
  });

  it("puts the live Group by behind the Automatic filter, named in plain words", () => {
    folderCopyWithHide();
    render(<QueryRegistry />);
    expect(document.querySelector(`[data-query-row-id="${LIVE_GROUPING_ID}"]`)).toBeNull();
    const filter = screen.getByRole("button", { name: /automatic/i });
    expect(filter.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(filter);
    expect(filter.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(`[data-query-row-id="${LIVE_GROUPING_ID}"]`)).not.toBeNull();
  });

  it("says nothing a developer would: no system, registry or engine shorthand", () => {
    folderCopyWithHide();
    useNamedQueryStore.getState().upsert(queryA);
    render(<QueryRegistry />);
    fireEvent.click(screen.getByRole("button", { name: /automatic/i }));
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/system|registry|pipeline|compound|\bsink\b/i);
    const titles = [...document.querySelectorAll("[title]")].map((element) => element.getAttribute("title") ?? "");
    for (const title of titles) expect(title).not.toMatch(/system|registry|pipeline|compound|\bsink\b/i);
    // The kind chips are in words too: a query over the Scene's nodes is a "find".
    expect(screen.getByRole("button", { name: "find" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /filter queries/i }).getAttribute("placeholder")).not.toMatch(/scene queries/);
  });

  it("says nothing while there are no queries", () => {
    render(<QueryRegistry />);
    expect(screen.queryByText("No queries yet")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Press|Tap|listed here/);
  });
});
