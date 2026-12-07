// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/entities/query/command/runQueryCommand", () => ({ runQueryCommand: vi.fn() }));

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { QueryRow } from "./QueryRow";
import type { QueryListItem } from "./useQueryRegistry";

const structural: QueryListItem = { id: "q1", handle: "wikidataseedq7259", type: "structural", badge: "loadAll", label: "Loaded people", summary: "source: demo", status: "done", count: 2, nodeIds: ["person-1"], enabled: true, canToggleEnabled: true, system: false, parentIds: [] };
const appearance: QueryListItem = { ...structural, id: "q2", type: "appearance", badge: "highlight", label: "Highlight people", summary: "kind:Person", canToggleEnabled: true };
const neverRunSelection: QueryListItem = { ...structural, id: "selection:current", type: "appearance", badge: "label", label: "Selection", summary: "0 nodes", status: "not-run", count: 0, nodeIds: [], system: false };

afterEach(() => {
  cleanup();
});

describe("QueryRow phase 2 contract", () => {
  it("single-clicks into same-query details and result rows", () => {
    vi.useFakeTimers();
    render(<QueryRow item={structural} />);
    const edit = screen.getByRole("button", { name: /edit loaded people/i });
    fireEvent.click(edit);
    act(() => vi.advanceTimersByTime(180));
    expect(edit.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-query-detail-id="q1"]')).toBeTruthy();
    expect(screen.getByText("person-1")).toBeTruthy();
    expect(document.querySelector('[data-query-editor-id="q1"]')).toBeFalsy();
    vi.useRealTimers();
  });

  it("double-clicks directly into edit without an intermediate detail flash", () => {
    vi.useFakeTimers();
    render(<QueryRow item={structural} />);
    const edit = screen.getByRole("button", { name: /edit loaded people/i });
    fireEvent.doubleClick(edit);
    act(() => vi.advanceTimersByTime(180));
    expect(document.querySelector('[data-query-editor-id="q1"]')).toBeTruthy();
    expect(document.querySelector('[data-query-detail-id="q1"]')).toBeFalsy();
    vi.useRealTimers();
  });

  it("exposes structural and appearance secondary facts through its inline editor trigger", () => {
    const { rerender } = render(<QueryRow item={structural} />);
    expect(screen.getByText("source: demo")).toBeTruthy();
    expect(screen.getByRole("button", { name: /edit loaded people/i })).toBeTruthy();
    rerender(<QueryRow item={appearance} />);
    expect(screen.getByText(/highlight · kind:person/i)).toBeTruthy();
  });

  it("keeps destructive and label actions hidden until the row is intentional", () => {
    render(<QueryRow item={structural} />);
    const deleteButton = screen.getByRole("button", { name: /delete loaded people/i });
    expect(deleteButton.parentElement?.className).toContain("invisible");
  });

  it("does not expose the durable handle in compact row chrome", () => {
    render(<QueryRow item={structural} />);
    expect(screen.queryByText(/@wikidataseedq7259/i)).toBeNull();
  });

  it("marks a row that sits in a Query folder as in a folder, never as a group (#125)", () => {
    const { rerender } = render(<QueryRow item={structural} />);
    expect(screen.queryByText("in folder")).toBeNull();
    rerender(<QueryRow item={structural} queryFolderId="group:legacy" />);
    expect(screen.getByText("in folder")).toBeTruthy();
    expect(screen.queryByText(/\bgroup\b/i)).toBeNull();
  });
});

describe("QueryRow — never-run selection/system rows (PG5 item 3)", () => {
  it("renders the row (it still lists) but with no status badge and no count-shaped summary", () => {
    render(<QueryRow item={neverRunSelection} />);
    // The row itself lists — title still renders.
    expect(screen.getByText("Selection")).toBeTruthy();
    // No leaked "0 nodes" summary, no leaked "not run" status.
    expect(screen.queryByText(/0 nodes/i)).toBeNull();
    expect(screen.queryByText(/not run/i)).toBeNull();
  });

  it("renders exactly as any other row once it has actually run", () => {
    const ranSelection: QueryListItem = { ...neverRunSelection, status: "done", count: 3, nodeIds: ["a", "b", "c"] };
    render(<QueryRow item={ranSelection} />);
    expect(screen.getByText("Selection")).toBeTruthy();
    expect(screen.getByText(/label · 0 nodes/i)).toBeTruthy();
    expect(screen.getByText("3 nodes")).toBeTruthy();
  });
});

describe("QueryRow — fetchOffer (#239)", () => {
  it("renders the fetchOffer button and triggers runQueryCommand on click", () => {
    const fetchOfferItem: QueryListItem = {
      ...appearance,
      summary: "No route on the graph",
      fetchOffer: {
        label: "Fetch path from Wikidata",
        sourceId: "src-1",
        command: { family: "remote", proposal: {} as any },
      },
    };
    render(<QueryRow item={fetchOfferItem} />);
    expect(screen.getByText("No route on the graph")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Fetch path from Wikidata" });
    expect(button).toBeTruthy();
    fireEvent.click(button);
    expect(runQueryCommand).toHaveBeenCalledWith(fetchOfferItem.fetchOffer!.command, { sourceId: "src-1" });
  });
});

