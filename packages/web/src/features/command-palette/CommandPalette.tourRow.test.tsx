// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { DEMO_TOUR_SEQUENCE_ID } from "@/features/tour/demo/demoTour";
import { useTourStore } from "@/features/tour/tourStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

// Ticket semantra/quiet-scene/133: the tour is the palette's first row while the Scene is empty.
describe("the tour row", () => {
  beforeEach(() => {
    localStorage.clear();
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(() => {
    cleanup();
    useNamedQueryStore.getState().clear();
    vi.restoreAllMocks();
  });

  const renderPalette = (query = "", onClose?: () => void) =>
    render(
      <CommandPaletteContent
        sourceId="test-source"
        query={query}
        setQuery={() => {}}
        onClose={onClose}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />,
    );

  const rows = () => screen.getAllByRole("option");

  it("leads the list while the Scene is empty", () => {
    renderPalette();
    expect(rows()[0]!.textContent).toContain("Take the tour");
    // The row is its words alone, no tagline.
    expect(rows()[0]!.textContent).not.toContain("Two minutes");
  });

  it("starts the tour when it is picked, and closes the palette", () => {
    const onClose = vi.fn();
    renderPalette("", onClose);
    act(() => {
      fireEvent.click(rows()[0]!);
    });
    expect(useTourStore.getState().status).toBe("running");
    expect(useTourStore.getState().activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    expect(onClose).toHaveBeenCalled();
  });

  it("does not start on a bare Enter, which still arms the leading template", () => {
    renderPalette();
    const input = screen.getAllByRole("textbox")[0]!;
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useTourStore.getState().status).toBe("idle");
  });

  it("is not there once the Scene has a query", () => {
    useNamedQueryStore.getState().upsert({
      id: "q1",
      handle: "q_1",
      label: "A seed",
      origin: "user",
      producer: { kind: "pipeline", source: byId(["n1"]), effectors: [] },
    });
    renderPalette();
    expect(screen.queryByText("Take the tour")).toBeNull();
  });

  it("is not there once the tour was finished", () => {
    useTourStore.setState({ completedTourIds: [DEMO_TOUR_SEQUENCE_ID] });
    renderPalette();
    expect(screen.queryByText("Take the tour")).toBeNull();
  });
});
