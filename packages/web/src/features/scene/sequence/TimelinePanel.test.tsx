// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useTourStore } from "@/features/tour/tourStore";

// Explicit generic: without it, TS infers a zero-arg function whose empty-array
// fields are `never[]`, which then rejects both `.mock.calls[0]![1]` (no second
// arg in the inferred signature) and later `mockResolvedValueOnce({ failedHandles:
// ["seed"] })` calls (string not assignable to never). The wrapper below always
// forwards the real (sequence, index) args at runtime regardless of this type.
const goToBlock = vi.fn<
  (sequence: unknown, index: number) => Promise<{
    index: number;
    superseded: boolean;
    missingHandles: string[];
    failedHandles: string[];
  }>
>(async () => ({
  index: 0,
  superseded: false,
  missingHandles: [],
  failedHandles: [],
}));
vi.mock("@/features/scene/sequence/sequencePlayer", () => ({
  goToBlock: (...args: unknown[]) => goToBlock(...(args as [unknown, number])),
}));
vi.mock("@/features/scene/sequence/blockStatsCapture", () => ({
  scheduleBlockStatsCapture: vi.fn(),
  captureBlockStatsNow: vi.fn(),
}));
const { revealTileInStrip } = vi.hoisted(() => ({ revealTileInStrip: vi.fn() }));
vi.mock("@/features/scene/sequence/revealTileInStrip", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./revealTileInStrip")>()),
  revealTileInStrip,
}));
vi.mock("@/features/scene/graph/style/graphVisualStyleStore", () => ({
  getNodeTypeColor: () => "#2ABFD4",
}));

// The Panel's Order by is the palette's shared function: here only that it is called, and what it answers.
const { orderTimelineByField, setOrderMode, stopOrdering } = vi.hoisted(() => ({
  orderTimelineByField: vi.fn(),
  setOrderMode: vi.fn(),
  stopOrdering: vi.fn(),
}));
vi.mock("@/features/scene/sequence/orderByField", () => ({
  orderableFields: () => [
    { field: "created", distinct: 12 },
    { field: "status", distinct: 1 },
  ],
  orderTimelineByField,
  setOrderMode,
  stopOrdering,
}));

const USER_QUERIES = [
  { id: "q1", handle: "seed", label: "Seed query", producer: { kind: "remote" } },
  // The newest user query: Capture names the new block after it.
  { id: "q2", handle: "path", label: "Rome to Paris", producer: { kind: "remote" } },
];
// Swapped by a case that needs a Scene with nothing to capture.
let queries = USER_QUERIES;
// A zustand store is a callable hook that ALSO carries `getState`. The Panel
// subscribes to queries (for the drift pip) as well as reading them
// imperatively in callbacks, so the mock has to support both shapes.
vi.mock("@/entities/query/store/namedQueryStore", () => ({
  useNamedQueryStore: Object.assign(
    (selector?: (state: { queries: typeof queries }) => unknown) =>
      selector ? selector({ queries }) : { queries },
    // The picker's modules subscribe at load.
    { getState: () => ({ queries }), subscribe: () => () => {} },
  ),
}));

const { TIMELINE_COPY, TimelinePanel, TimelineSteps, timelineForm } = await import("./TimelinePanel");

afterEach(() => {
  cleanup();
  queries = USER_QUERIES;
});

describe("TimelinePanel", () => {
  beforeEach(() => {
    goToBlock.mockClear();
    useSequenceStore.getState().clear();
    useTourStore.setState({ reconciling: false });
  });

  // Ticket 124: Grow or One step, only while the Timeline has an order.
  it("offers Grow and One step only on an ordered Timeline, and sets the mode on a click", () => {
    setOrderMode.mockClear();
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    const { unmount } = render(<TimelinePanel />);
    expect(screen.queryByRole("group", { name: TIMELINE_COPY.mode })).toBeNull();
    unmount();

    const [sequence] = useSequenceStore.getState().sequences;
    useSequenceStore.getState().setSequenceOrder(sequence!.id, { orderBy: "created" });
    render(<TimelinePanel />);
    expect(screen.getByRole("radio", { name: TIMELINE_COPY.grow }).getAttribute("data-state")).toBe("on");
    fireEvent.click(screen.getByRole("radio", { name: TIMELINE_COPY.slice }));
    expect(setOrderMode).toHaveBeenCalledWith(sequence!.id, "slice");
  });

  it("Play starts the Timeline, Escape in the Panel stops it", async () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "One" });
    store.appendBlock({ id: "b2", enables: ["seed"], label: "Two" });
    const { container } = render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: TIMELINE_COPY.play }));
    expect(screen.getByRole("button", { name: TIMELINE_COPY.pause })).toBeTruthy();
    fireEvent.keyDown(container.firstElementChild as HTMLElement, { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: TIMELINE_COPY.play })).toBeTruthy());
  });

  // R14: saved tours name `filmstrip`; the Panel's root now carries it.
  it("carries the tour's filmstrip anchor on its root", () => {
    const { container } = render(<TimelinePanel />);
    expect((container.firstElementChild as HTMLElement).getAttribute("data-tour-anchor")).toBe("filmstrip");
  });

  // The first Capture is the toolbar's or the header's: an empty Panel says so and offers it.
  it("with no step, says how to make one and offers Capture", () => {
    render(<TimelinePanel />);
    expect(screen.getByText(TIMELINE_COPY.empty)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Capture block" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Steps" })).toBeNull();
  });

  it("Capture with no step makes the first one", () => {
    render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: "Capture block" }));
    expect(useSequenceStore.getState().sequences[0]!.blocks).toHaveLength(1);
    expect(screen.getByRole("list", { name: "Steps" })).toBeTruthy();
  });

  // As the toolbar's: a Scene with no query the person made has nothing to capture.
  it("disables Capture with nothing to capture, and says why", () => {
    queries = [];
    render(<TimelinePanel />);
    const capture = screen.getByRole("button", { name: "Capture block" }) as HTMLButtonElement;
    expect(capture.disabled).toBe(true);
    expect(capture.title).toMatch(/add a query to the scene first/i);
  });

  it("shows the steps with Capture in its header", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    render(<TimelinePanel />);
    expect(screen.getByRole("list", { name: "Steps" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /capture block/i })).toBeTruthy();
  });

  // Capture semantics (owner, 2026-09-27): the first click used to look like it
  // silently re-captured the tile you were on. Capture now ALWAYS makes a new
  // block, right after the current one, and selects it. Overwriting is a
  // separate, explicit "Update block".
  it("Capture appends a NEW block after the current one and selects it, leaving the current block alone", () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    store.appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    store.setCurrentBlockIndex(0);

    render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: /capture block/i }));

    const state = useSequenceStore.getState();
    const blocks = state.sequences[0]!.blocks;
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ id: "b1", enables: ["seed"], label: "Seed" });
    expect(blocks[1]!.id).not.toBe("b1");
    expect(blocks[1]!.enables).toEqual(["seed", "path"]);
    expect(blocks[2]!.id).toBe("b2");
    expect(state.currentBlockIndex).toBe(1);
    // Capturing describes the scene you already have: nothing to reconcile.
    expect(goToBlock).not.toHaveBeenCalled();
  });

  it("names the captured block after the newest user query in the scene", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: /capture block/i }));

    expect(useSequenceStore.getState().sequences[0]!.blocks[1]!.label).toBe("Rome to Paris");
    expect(screen.getByRole("button", { name: /^Rome to Paris\./ })).toBeTruthy();
  });

  it("Capture never overwrites, however many times it is clicked", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });

    render(<TimelinePanel />);
    const capture = screen.getByRole("button", { name: /capture block/i });
    fireEvent.click(capture);
    fireEvent.click(capture);

    const blocks = useSequenceStore.getState().sequences[0]!.blocks;
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toEqual({ id: "b1", enables: ["seed"], label: "Seed" });
  });

  // A new tile past the right edge of an overflowing strip is invisible, which
  // is how a Capture looked like it did nothing. Review M7: only the STRIP may
  // scroll. `scrollIntoView` also scrolls any clipping ancestor, hidden-overflow
  // layout included, on a short viewport.
  it("reveals the newly current tile by scrolling the strip alone", () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
      render(<TimelinePanel />);
      revealTileInStrip.mockClear();

      fireEvent.click(screen.getByRole("button", { name: /capture block/i }));

      const tile = revealTileInStrip.mock.calls.at(-1)?.[0] as HTMLElement;
      expect(tile.getAttribute("aria-label")).toMatch(/^Rome to Paris\./);
      // The helper finds the strip by this marker, never by walking ancestors.
      expect(tile.closest("[data-filmstrip-scroller]")).not.toBeNull();
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  // Capture used to live INSIDE the scrolling strip, after the last tile. Past
  // about seven blocks it scrolled out of sight. In the Panel it is in the header.
  it("keeps Capture in the header, outside the scrolling steps, so it never scrolls away", () => {
    const store = useSequenceStore.getState();
    for (let i = 1; i <= 9; i++) store.appendBlock({ id: `b${i}`, enables: ["seed"] });

    render(<TimelinePanel />);
    const capture = screen.getByRole("button", { name: /capture block/i });
    const scroller = screen.getByRole("list", { name: "Steps" }).closest("[data-filmstrip-scroller]");
    expect(scroller).not.toBeNull();
    expect(scroller!.contains(capture)).toBe(false);
    expect(capture.closest("header")).not.toBeNull();
  });

  it("renders one thumbnail per block and jumps on click", async () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    store.appendBlock({ id: "b2", enables: ["seed", "path"], label: "Path" });

    render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Seed\./ }));

    await waitFor(() => expect(goToBlock).toHaveBeenCalled());
    expect(goToBlock.mock.calls[0]![1]).toBe(0);
    expect(useSequenceStore.getState().currentBlockIndex).toBe(0);
  });

  it("prefers narration title over the Block N fallback", () => {
    useSequenceStore.getState().setSequences(
      [
        {
          id: "s1",
          title: "T",
          blocks: [
            { id: "b1", enables: [], narration: { title: "One query, live data", body: "x" } },
          ],
        },
      ],
      "s1",
    );
    render(<TimelinePanel />);
    expect(screen.getByText("One query, live data")).toBeTruthy();
    expect(screen.queryByText("Block 1")).toBeNull();
  });

  it("prefers an explicit label over narration, since Rename is a deliberate user act", () => {
    useSequenceStore.getState().setSequences(
      [
        {
          id: "s1",
          title: "T",
          blocks: [
            {
              id: "b1",
              enables: [],
              label: "Renamed block",
              narration: { title: "One query, live data", body: "x" },
            },
          ],
        },
      ],
      "s1",
    );
    render(<TimelinePanel />);
    expect(screen.getByText("Renamed block")).toBeTruthy();
    expect(screen.queryByText("One query, live data")).toBeNull();
  });

  it("falls back to the positional Block N label when neither label nor narration exists", () => {
    useSequenceStore.getState().setSequences(
      [
        {
          id: "s1",
          title: "T",
          blocks: [{ id: "b1", enables: [] }],
        },
      ],
      "s1",
    );
    render(<TimelinePanel />);
    expect(screen.getByText("Block 1")).toBeTruthy();
  });

  it("carries the resolved title into the tile's aria-label, not just its visible text", () => {
    useSequenceStore.getState().setSequences(
      [
        {
          id: "s1",
          title: "T",
          blocks: [
            { id: "b1", enables: [], narration: { title: "One query, live data", body: "x" } },
          ],
        },
      ],
      "s1",
    );
    render(<TimelinePanel />);
    const button = screen.getByRole("button", { name: /^One query, live data\./ });
    expect(button.getAttribute("aria-label")).toMatch(/^One query, live data\./);
  });

  it("records per-handle failures on the block it visited", async () => {
    goToBlock.mockResolvedValueOnce({
      index: 0,
      superseded: false,
      missingHandles: [],
      failedHandles: ["seed"],
    });
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });

    render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Seed\./ }));

    await waitFor(() =>
      expect(useSequenceStore.getState().failedHandlesByBlockId.b1).toEqual(["seed"]),
    );
  });

  it("writes nothing when a newer jump superseded the run", async () => {
    goToBlock.mockResolvedValueOnce({
      index: 0,
      superseded: true,
      missingHandles: [],
      failedHandles: ["seed"],
    });
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });

    render(<TimelinePanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Seed\./ }));

    await waitFor(() => expect(goToBlock).toHaveBeenCalled());
    expect(useSequenceStore.getState().failedHandlesByBlockId.b1).toBeUndefined();
  });

  it("writes a renamed block through to the store", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Rename"));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Grow" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.label).toBe("Grow");
  });

  it("does not jump blocks when renaming", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    goToBlock.mockClear();

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Rename"));

    expect(goToBlock).not.toHaveBeenCalled();
  });

  it("Update block overwrites the block with the live query set, explicitly, without moving the scene", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    goToBlock.mockClear();

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Update block"));

    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.enables).toEqual([
      "seed",
      "path",
    ]);
    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.label).toBe("Seed");
  });

  it("does not jump blocks or add one when updating a block", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    goToBlock.mockClear();

    render(<TimelinePanel />);
    // Path is current: the only tile Update block acts on.
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Path\./ }));
    fireEvent.click(screen.getByText("Update block"));
    expect(useSequenceStore.getState().sequences[0]!.blocks).toHaveLength(2);
    expect(useSequenceStore.getState().currentBlockIndex).toBe(1);

    expect(goToBlock).not.toHaveBeenCalled();
  });

  // Review M4: Update block writes the scene on screen, which belongs to the
  // current block. On another tile it would copy one block's scene into another.
  it("never lets Update block overwrite a tile other than the current one", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Update block"));

    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.enables).toEqual(["seed"]);
  });

  it("moves a block right through the store", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Move right"));

    expect(useSequenceStore.getState().sequences[0]!.blocks.map((b) => b.id)).toEqual([
      "b2",
      "b1",
    ]);
  });

  it("does not jump blocks when moving", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    goToBlock.mockClear();

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Move right"));

    expect(goToBlock).not.toHaveBeenCalled();
  });

  it("deletes a block through the store", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Delete"));

    expect(useSequenceStore.getState().sequences[0]!.blocks.map((b) => b.id)).toEqual(["b2"]);
  });

  it("does not jump blocks when deleting", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    goToBlock.mockClear();

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    fireEvent.click(screen.getByText("Delete"));

    expect(goToBlock).not.toHaveBeenCalled();
  });

  it("disables Move right on the last block's menu item", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["path"], label: "Path" });

    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Path\./ }));
    const item = screen.getByText("Move right").closest('[role="menuitem"]');
    expect(item?.getAttribute("data-disabled")).not.toBeNull();
  });

  // Capturing while a tour beat is still reconciling would record a
  // half-reconciled scene as if the visitor had meant it.
  it("stands the capture control down while a tour beat is reconciling", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useTourStore.setState({ reconciling: true });

    render(<TimelinePanel />);
    const capture = screen.getByRole("button", { name: /capture block/i });

    expect((capture as HTMLButtonElement).disabled).toBe(true);
    // The accessible name has to say WHY, not just go dead.
    expect(capture.getAttribute("aria-label")).toMatch(/unavailable/i);

    fireEvent.click(capture);
    expect(useSequenceStore.getState().sequences[0]!.blocks).toHaveLength(1);
  });

  it("lays the steps in a row when the Panel is wide and short, else in a column", () => {
    expect(timelineForm(1000, 176)).toBe("strip");
    expect(timelineForm(360, 700)).toBe("list");
    expect(timelineForm(400, 300)).toBe("list");
    expect(timelineForm(0, 0)).toBe("list");
  });

  it("says where the Timeline stands, and steps with Previous and Next", async () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    store.appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    store.appendBlock({ id: "b3", enables: ["path"], label: "More" });
    store.setCurrentBlockIndex(1);
    render(<TimelinePanel />);
    expect(screen.getByTestId("timeline-count").textContent).toBe("Step 2 of 3");

    goToBlock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Next step (])" }));
    await waitFor(() => expect(goToBlock.mock.calls[0]![1]).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "Previous step ([)" }));
    await waitFor(() => expect(goToBlock.mock.calls[1]![1]).toBe(1));
  });

  it("counts the steps while the Timeline is not positioned, and disables Previous and Next at the ends", () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    store.appendBlock({ id: "b2", enables: ["path"], label: "Path" });
    store.setCurrentBlockIndex(null);
    render(<TimelinePanel />);
    expect(screen.getByTestId("timeline-count").textContent).toBe("2 steps");
    expect((screen.getByRole("button", { name: "Previous step ([)" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Next step (])" }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();

    store.setCurrentBlockIndex(1);
    render(<TimelinePanel />);
    expect((screen.getByRole("button", { name: "Next step (])" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("steps with [ and ] pressed inside the Panel, but not in a field", async () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    store.addSequence({ id: "other", title: "Other", blocks: [{ id: "o1", enables: ["seed"] }] });
    store.setCurrentBlockIndex(null);
    render(<TimelinePanel />);
    goToBlock.mockClear();

    fireEvent.keyDown(screen.getByRole("list", { name: "Steps" }), { key: "]" });
    await waitFor(() => expect(goToBlock.mock.calls[0]![1]).toBe(0));
    // One press, one step: nothing else in the Panel steps it too.
    expect(goToBlock).toHaveBeenCalledTimes(1);

    goToBlock.mockClear();
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Timeline" }), { key: "]" });
    expect(goToBlock).not.toHaveBeenCalled();
  });

  it("switches between the Workspace's Timelines with its picker", () => {
    const store = useSequenceStore.getState();
    store.appendBlock({ id: "b1", enables: ["seed"], label: "Seed" }, "Mine");
    store.addSequence({ id: "other", title: "Other", blocks: [{ id: "o1", enables: ["seed"] }] });
    render(<TimelinePanel />);
    const picker = screen.getByRole("combobox", { name: "Timeline" });
    fireEvent.change(picker, { target: { value: "other" } });
    expect(useSequenceStore.getState().activeSequenceId).toBe("other");
  });

  // scene-ux §3.5: a generated Timeline (§4) passes no edit handlers, and its tiles offer nothing to edit.
  it("draws read-only steps, with no menu and no rename, when no edit handlers are given", () => {
    const onVisit = vi.fn();
    render(
      <TimelineSteps
        blocks={[
          { id: "b1", enables: ["seed"], label: "Seed" },
          { id: "b2", enables: ["path"], label: "Path" },
        ]}
        currentIndex={0}
        form="list"
        statsByBlockId={{}}
        failedHandlesByBlockId={{}}
        currentDrifted={false}
        onVisit={onVisit}
      />,
    );
    const tile = screen.getByRole("button", { name: /^Path\./ });
    fireEvent.contextMenu(tile);
    expect(screen.queryByRole("menuitem")).toBeNull();
    for (const item of ["Rename", "Update block", "Move left", "Move right", "Delete"]) {
      expect(screen.queryByText(item)).toBeNull();
    }
    expect(screen.queryByRole("textbox")).toBeNull();

    // Visiting a step still works.
    fireEvent.click(tile);
    expect(onVisit).toHaveBeenCalledWith(1);
  });

  it("offers the whole menu on the Panel's own Timeline, which passes the edit handlers", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    render(<TimelinePanel />);
    fireEvent.contextMenu(screen.getByRole("button", { name: /^Seed\./ }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Rename",
      expect.stringContaining("Update block"),
      "Move left",
      "Move right",
      "Delete",
    ]);
  });

  it("names a lone Timeline instead of offering a picker", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" }, "Mine");
    render(<TimelinePanel />);
    expect(screen.queryByRole("combobox", { name: "Timeline" })).toBeNull();
    expect(screen.getByText("Mine")).toBeTruthy();
  });

  describe("Order by", () => {
    beforeEach(() => orderTimelineByField.mockReset());

    const openPicker = () => {
      render(<TimelinePanel />);
      fireEvent.click(screen.getByRole("button", { name: "Order by" }));
    };

    it("sits in the header and opens a field picker", () => {
      openPicker();
      const menu = screen.getByRole("menu", { name: "Order by" });
      expect(screen.getByRole("searchbox", { name: "Search the fields" })).toBeTruthy();
      expect(menu.textContent).toContain("created");
      expect(menu.textContent).toContain("12 values");
      expect(menu.textContent).toContain("1 value");
    });

    it("picking a field makes the Timeline through the shared function and closes the picker", () => {
      orderTimelineByField.mockReturnValue({ ok: true, steps: 12 });
      openPicker();
      fireEvent.click(screen.getByRole("menuitemradio", { name: /created/ }));
      expect(orderTimelineByField).toHaveBeenCalledWith("created");
      expect(screen.queryByRole("menu", { name: "Order by" })).toBeNull();
    });

    it("shows a refusal's words and keeps the picker open", () => {
      orderTimelineByField.mockReturnValue({ ok: false, message: "No node in the Scene has a value for status." });
      openPicker();
      fireEvent.click(screen.getByRole("menuitemradio", { name: /status/ }));
      expect(screen.getByRole("alert").textContent).toBe("No node in the Scene has a value for status.");
      expect(screen.getByRole("menu", { name: "Order by" })).toBeTruthy();
    });
  });
});
