// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OrderControl } from "./OrderControl";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { orderTimelineByField } from "@/features/scene/sequence/orderByField";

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
    vi.unstubAllGlobals();
  });

  it("opens the field picker, which lists the fields with values", () => {
    render(<OrderControl />);
    const menu = within(openMenu()).getByRole("menu", { name: "Order by" });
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
});
