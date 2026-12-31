// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OrderControl } from "./OrderControl";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { orderTimelineByField } from "@/features/scene/sequence/orderByField";

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// Ten nodes split evenly on `assembly`: the one field with a value to order by.
const SCENE = {
  nodes: Array.from({ length: 10 }, (_, index) => ({
    id: `n${index}`,
    label: `n${index}`,
    type: "code",
    properties: { assembly: index % 2 === 0 ? "core" : "ui" },
  })),
  links: [],
};

/** A key row's name: the first line of the row, above its hint and count. */
const labelOf = (row: HTMLElement) => row.querySelector("span span")?.textContent;

const timelineOf = () =>
  useSequenceStore.getState().sequences.map((sequence) => ({
    title: sequence.title,
    blocks: sequence.blocks.map((block) => block.label),
  }));

const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: "Order by" }));
  return screen.getByRole("dialog", { name: "Order by options" });
};

describe("OrderControl", () => {
  beforeEach(async () => {
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
    __resetQueryHistoryForTest();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    cleanup();
    __resetQueryHistoryForTest();
    vi.unstubAllGlobals();
  });

  it("opens the field picker, which lists the fields with values and hides Stop ordering when idle", () => {
    render(<OrderControl />);
    const dialog = openMenu();
    expect(within(dialog).queryByRole("button", { name: "Stop ordering" })).toBeNull();
    const menu = within(dialog).getByRole("menu", { name: "Order by" });
    expect(within(menu).getAllByRole("menuitemradio").map(labelOf)).toEqual(["assembly"]);
    expect(menu.textContent).toContain("2 values");
  });

  it("picking a field makes the same Timeline the palette makes, closes the menu and shows as pressed", () => {
    orderTimelineByField("assembly");
    const fromPalette = timelineOf();
    expect(fromPalette[0]!.blocks.length).toBeGreaterThan(0);
    useSequenceStore.getState().clear();
    useNamedQueryStore.getState().clear();

    render(<OrderControl />);
    expect(screen.getByRole("button", { name: "Order by" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(openMenu()).getByRole("menuitemradio", { name: /assembly/ }));
    expect(timelineOf()).toEqual(fromPalette);
    expect(screen.queryByRole("dialog", { name: "Order by options" })).toBeNull();
    expect(screen.getByRole("button", { name: "Order by" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("Stop ordering ends the order, keeps prior grouping, and one undo brings it back (ticket 365)", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await settle();

    render(<OrderControl />);
    fireEvent.click(within(openMenu()).getByRole("menuitemradio", { name: /assembly/ }));
    await settle();
    expect(screen.getByRole("button", { name: "Order by" }).getAttribute("aria-pressed")).toBe("true");
    expect(timelineOf()).toHaveLength(1);

    const dialog = openMenu();
    const stop = within(dialog).getByRole("button", { name: "Stop ordering" });
    const search = within(dialog).getByRole("searchbox", { name: "Search the fields" });
    // Stop ordering sits at the top, above the search box and field list.
    expect(stop.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(stop);
    await settle();

    expect(screen.queryByRole("dialog", { name: "Order by options" })).toBeNull();
    expect(screen.getByRole("button", { name: "Order by" }).getAttribute("aria-pressed")).toBe("false");
    expect(timelineOf()).toEqual([]);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.keys).toEqual([
      { kind: "algorithm", algorithm: "louvain" },
    ]);

    await act(async () => {
      expect(await undo()).toBe(true);
    });
    expect(screen.getByRole("button", { name: "Order by" }).getAttribute("aria-pressed")).toBe("true");
    expect(timelineOf()).toHaveLength(1);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.keys).toEqual([
      { kind: "order", field: "assembly" },
      { kind: "algorithm", algorithm: "louvain" },
    ]);
  });

  it("Stop ordering after two orders in a row leaves the button unpressed, and one undo presses it again (ticket 365)", async () => {
    orderTimelineByField("assembly");
    await settle();
    orderTimelineByField("type");
    await settle();
    render(<OrderControl />);
    fireEvent.click(within(openMenu()).getByRole("button", { name: "Stop ordering" }));
    await settle();

    const button = () => screen.getByRole("button", { name: "Order by" });
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(timelineOf()).toEqual([]);
    expect(within(openMenu()).queryByRole("button", { name: "Stop ordering" })).toBeNull();

    await act(async () => {
      expect(await undo()).toBe(true);
    });
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(button().textContent).toContain("type");
    expect(timelineOf()).toHaveLength(2);
  });
});
