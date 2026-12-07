// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JobsPopup } from "./JobsPopup";

import { JOB_CARD_DELAY_MS } from "@/features/workspace/hooks/useActiveJobs";
import { jobRuntime } from "@/shared/jobs/jobRuntime";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

// The real path: a producer drives `jobRuntime`, the popup reads `useActiveJobs(null)`.
describe("JobsPopup (070): the app's imports, in one place on the Scene", () => {
  // Fake time, so the two-second wait before a card (130) is stepped, not slept.
  beforeEach(() => {
    vi.useFakeTimers();
    useLocalJobStore.getState().clearAll();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useLocalJobStore.getState().clearAll();
  });

  it("draws nothing while no import runs", () => {
    const { container } = render(<JobsPopup />);
    expect(container.firstChild).toBeNull();
  });

  it("shows a running import with the spinner, its label, its progress line and a bar once the total is known", () => {
    render(<JobsPopup />);
    let id = "";
    act(() => {
      id = jobRuntime.start({ kind: "import", label: "wiki" });
    });
    act(() => void vi.advanceTimersByTime(JOB_CARD_DELAY_MS));
    const popup = screen.getByRole("status", { name: "Imports" });
    expect(within(popup).getByText("wiki")).toBeTruthy();
    expect(within(popup).getByText("running")).toBeTruthy();
    expect(within(popup).queryByRole("progressbar")).toBeNull();

    act(() => jobRuntime.progress(id, { completed: 2, total: 10, message: "Working out what 10 notes are about. 2 of 10." }));
    expect(within(popup).getByText("Working out what 10 notes are about. 2 of 10.")).toBeTruthy();
    const bar = within(popup).getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("2");
    expect(bar.getAttribute("aria-valuemax")).toBe("10");

    // With no message, the count says how far it has got.
    act(() => jobRuntime.progress(id, { completed: 3, total: 10 }));
    expect(within(popup).getByText("3 of 10")).toBeTruthy();
  });

  it("shows no card for an import that ends within two seconds, and none while it runs that long", () => {
    const { container } = render(<JobsPopup />);
    let id = "";
    act(() => {
      id = jobRuntime.start({ kind: "import", label: "sample" });
    });
    act(() => void vi.advanceTimersByTime(JOB_CARD_DELAY_MS - 1));
    expect(container.firstChild).toBeNull();
    act(() => {
      jobRuntime.finish(id, { status: "succeeded", count: { datasetsCount: 1, nodesCount: 393 } });
    });
    // It ended under two seconds: never a card, however long the finished job lingers in the store.
    act(() => void vi.advanceTimersByTime(JOB_CARD_DELAY_MS * 2));
    expect(container.firstChild).toBeNull();
  });

  it("shows the card of an import still running at two seconds, then its finished state", () => {
    render(<JobsPopup />);
    let id = "";
    act(() => {
      id = jobRuntime.start({ kind: "import", label: "slow" });
    });
    expect(screen.queryByRole("status", { name: "Imports" })).toBeNull();
    act(() => void vi.advanceTimersByTime(JOB_CARD_DELAY_MS));
    expect(within(screen.getByRole("status", { name: "Imports" })).getByText("running")).toBeTruthy();
    act(() => {
      jobRuntime.finish(id, { status: "succeeded", count: { datasetsCount: 1, nodesCount: 5 } });
    });
    expect(within(screen.getByRole("status", { name: "Imports" })).getByText("done")).toBeTruthy();
  });

  it("shows a failure at once: the person must see it", () => {
    render(<JobsPopup />);
    act(() => {
      const id = jobRuntime.start({ kind: "import", label: "void" });
      jobRuntime.finish(id, { status: "failed", error: "No notes were found in void." });
    });
    expect(within(screen.getByRole("status", { name: "Imports" })).getByText("No notes were found in void.")).toBeTruthy();
  });

  it("shows what a finished import made, and a note it left beside it", () => {
    render(<JobsPopup />);
    act(() => {
      const id = jobRuntime.start({ kind: "import", label: "repo" });
      vi.advanceTimersByTime(JOB_CARD_DELAY_MS);
      jobRuntime.finish(id, { status: "succeeded", count: { datasetsCount: 1, nodesCount: 1200 }, note: "3 files were left out." });
    });
    const popup = screen.getByRole("status", { name: "Imports" });
    expect(within(popup).getByText("done")).toBeTruthy();
    expect(within(popup).getByText("1 Dataset, 1,200 nodes")).toBeTruthy();
    expect(within(popup).getByText("3 files were left out.")).toBeTruthy();
  });

  it("shows a failed import's error until it is dismissed", () => {
    render(<JobsPopup />);
    act(() => {
      const id = jobRuntime.start({ kind: "import", label: "void" });
      jobRuntime.finish(id, { status: "failed", error: "No notes were found in void." });
    });
    const popup = screen.getByRole("status", { name: "Imports" });
    expect(within(popup).getByText("error")).toBeTruthy();
    expect(within(popup).getByText("No notes were found in void.")).toBeTruthy();

    fireEvent.click(within(popup).getByRole("button", { name: "Dismiss void" }));
    expect(screen.queryByRole("status", { name: "Imports" })).toBeNull();
  });

  it("offers no dismiss while an import runs", () => {
    render(<JobsPopup />);
    act(() => {
      jobRuntime.start({ kind: "import", label: "wiki" });
    });
    expect(screen.queryByRole("button", { name: /dismiss/i })).toBeNull();
  });

  it("leaves a source's own jobs to that source's list", () => {
    render(<JobsPopup />);
    act(() => {
      jobRuntime.start({ kind: "wikidata:seed", label: "Seed", sourceId: "s1" });
    });
    expect(screen.queryByRole("status", { name: "Imports" })).toBeNull();
  });

  it("is placed by its layout zone, with no position or z-index of its own", () => {
    const { container } = render(<JobsPopup />);
    act(() => {
      jobRuntime.start({ kind: "import", label: "wiki" });
    });
    act(() => void vi.advanceTimersByTime(JOB_CARD_DELAY_MS));
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).not.toMatch(/\b(absolute|fixed)\b/);
    expect(root.className).not.toMatch(/\bz-/);
  });
});
