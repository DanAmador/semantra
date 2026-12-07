// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";

/**
 * The live query set the panel is bound against. Mutated per test to simulate the
 * visitor toggling queries in the Scene Queries list.
 */
let queries: Array<{
  id: string;
  handle: string;
  producer: { kind: string };
  enabled?: boolean;
}> = [];

vi.mock("@/entities/query/store/namedQueryStore", () => ({
  useNamedQueryStore: Object.assign(
    (selector?: (state: { queries: typeof queries }) => unknown) =>
      selector ? selector({ queries }) : { queries },
    { getState: () => ({ queries }) },
  ),
}));

const { CurrentBlockBinding } = await import("./CurrentBlockBinding");

afterEach(cleanup);

describe("CurrentBlockBinding", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
    queries = [
      { id: "q1", handle: "seed", producer: { kind: "remote" } },
      { id: "q2", handle: "path", producer: { kind: "remote" } },
    ];
  });

  it("renders nothing when no block is current", () => {
    const { container } = render(<CurrentBlockBinding />);
    expect(container.firstChild).toBeNull();
  });

  it("reports in sync when the live queries match the block", () => {
    useSequenceStore
      .getState()
      .appendBlock({ id: "b1", enables: ["seed", "path"], label: "Seed" });
    render(<CurrentBlockBinding />);
    expect(screen.getByText("in sync")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Update/ })).toBeNull();
  });

  it("names a narrated block by its beat title, the same name its tile shows", () => {
    useSequenceStore.getState().appendBlock({
      id: "b1",
      enables: ["seed", "path"],
      narration: { title: "Pull on any thread", body: "x" },
    });
    render(<CurrentBlockBinding />);
    expect(screen.getByText("Pull on any thread")).toBeTruthy();
  });

  it("names the block that governs the list", () => {
    useSequenceStore
      .getState()
      .appendBlock({ id: "b1", enables: ["seed", "path"], label: "Opening shot" });
    render(<CurrentBlockBinding />);
    expect(screen.getByText("Opening shot")).toBeTruthy();
  });

  // The whole point: a panel toggle used to disappear silently on the next block
  // click. Now it is visible and has an explicit resolution.
  it("counts drift and offers Update block when a query is switched off", () => {
    useSequenceStore
      .getState()
      .appendBlock({ id: "b1", enables: ["seed", "path"], label: "Seed" });
    queries = [
      { id: "q1", handle: "seed", producer: { kind: "remote" } },
      { id: "q2", handle: "path", producer: { kind: "remote" }, enabled: false },
    ];
    render(<CurrentBlockBinding />);
    expect(screen.getByText("1 unsaved change")).toBeTruthy();
    const update = screen.getByRole("button", { name: /Update Seed/ });
    // Same verb as the tile menu: one name for the one overwrite action.
    expect(update.textContent).toBe("Update block");
  });

  it("pluralises the change count", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed", "path"] });
    queries = [{ id: "q3", handle: "other", producer: { kind: "remote" } }];
    render(<CurrentBlockBinding />);
    // seed + path removed, other added.
    expect(screen.getByText("3 unsaved changes")).toBeTruthy();
  });

  it("Update block folds the live set into the block", () => {
    useSequenceStore
      .getState()
      .appendBlock({ id: "b1", enables: ["seed", "path"], label: "Seed" });
    queries = [{ id: "q1", handle: "seed", producer: { kind: "remote" } }];
    render(<CurrentBlockBinding />);

    fireEvent.click(screen.getByRole("button", { name: /Update Seed/ }));

    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.enables).toEqual([
      "seed",
    ]);
  });

  // Update block is editorial: it moves the BLOCK to the queries, never the scene to
  // the block, so it must not move the visitor's position in the sequence.
  it("Update block does not change the current position", () => {
    const store = useSequenceStore.getState();
    // Block 1's set is deliberately DISJOINT from the live queries, so "untouched"
    // and "recaptured" cannot look the same at the end of this test.
    store.appendBlock({ id: "b1", enables: ["alpha"] });
    store.appendBlock({ id: "b2", enables: ["seed", "path"] });
    useSequenceStore.getState().setCurrentBlockIndex(1);
    queries = [{ id: "q1", handle: "seed", producer: { kind: "remote" } }];
    render(<CurrentBlockBinding />);

    fireEvent.click(screen.getByRole("button", { name: /Update/ }));

    expect(useSequenceStore.getState().currentBlockIndex).toBe(1);
    // Only the block that was current is rewritten.
    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.enables).toEqual([
      "alpha",
    ]);
    expect(useSequenceStore.getState().sequences[0]!.blocks[1]!.enables).toEqual([
      "seed",
    ]);
  });
});
