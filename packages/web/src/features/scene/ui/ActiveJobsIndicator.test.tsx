// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActiveJobsIndicator } from "./ActiveJobsIndicator";

import type { RuntimeJob } from "@/features/workspace/hooks/useActiveJobs";

const runningJob = (id: string): RuntimeJob => ({
  id,
  kind: "query-run",
  state: "running",
  target: { type: "query", queryId: id, handle: id },
  startedAt: 1000,
});

// Stub the hook directly, this is a presentation-only component test (FU-J4),
// not a re-test of the useActiveJobs projection (already covered by
// useActiveJobs.test.ts).
let jobs: RuntimeJob[] = [];
vi.mock("@/features/workspace/hooks/useActiveJobs", async (importActual) => ({
  ...(await importActual<typeof import("@/features/workspace/hooks/useActiveJobs")>()),
  useActiveJobs: () => jobs,
}));

describe("ActiveJobsIndicator — FU-J4 collapsed sink re-score reachability", () => {
  afterEach(() => {
    cleanup();
    jobs = [];
  });

  it("surfaces the queued sink-score job's re-score action beside the COLLAPSED pill and invokes action.run on click", () => {
    const run = vi.fn();
    jobs = [
      {
        id: "sink-score:staleness",
        kind: "sink-score",
        state: "queued",
        target: { type: "sink", sinkQueryId: "staleness" },
        progress: { completed: 3 },
        action: { label: "Re-score 3 nodes", run },
        startedAt: 1000,
      },
    ];

    render(<ActiveJobsIndicator sourceId="s1" />);

    // Collapsed by default, the tray toggle has not been expanded.
    const toggle = screen.getByRole("button", { name: /job/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    // The re-score action is reachable without expanding.
    const rescoreButton = screen.getByRole("button", { name: /re-score 3 nodes/i });
    expect(rescoreButton).toBeTruthy();

    rescoreButton.click();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does NOT surface an inline action for other job kinds/states (e.g. a throttled sink job with no queued staleness job)", () => {
    jobs = [
      {
        id: "sink-score:a",
        kind: "sink-score",
        state: "throttled",
        target: { type: "sink", sinkQueryId: "a" },
        startedAt: 1000,
      },
      {
        id: "import:b",
        kind: "import",
        state: "queued",
        target: { type: "source", sourceId: "b" },
        action: { label: "Retry import", run: vi.fn() },
        startedAt: 1000,
      },
    ];

    render(<ActiveJobsIndicator sourceId="s1" />);

    expect(screen.queryByRole("button", { name: /re-score/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry import/i })).toBeNull();
  });

  it("does not force auto-expand when a queued sink-score job appears — stays collapsed", () => {
    jobs = [
      {
        id: "sink-score:staleness",
        kind: "sink-score",
        state: "queued",
        target: { type: "sink", sinkQueryId: "staleness" },
        action: { label: "Re-score 1 node", run: vi.fn() },
        startedAt: 1000,
      },
    ];

    render(<ActiveJobsIndicator sourceId="s1" />);

    const toggle = screen.getByRole("button", { name: /job/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("ActiveJobsIndicator UA5 contract: never over panel content", () => {
  afterEach(() => {
    cleanup();
    jobs = [];
  });

  it("is placed by its own layout zone, with no position or z-index of its own (#83)", () => {
    jobs = [runningJob("q1")];
    const { container } = render(<ActiveJobsIndicator sourceId="s1" />);
    const root = container.firstElementChild as HTMLElement;

    // UA5: the old absolutely placed z-20 pill rendered ON TOP of panels. It now
    // mounts into the bottom-right zone, which never overlaps the panel dock, so
    // it must not re-position or re-stack itself over neighbouring zones.
    expect(root.className).not.toMatch(/\b(absolute|fixed)\b/);
    expect(root.className).not.toMatch(/\bz-/);
  });
});

describe("ActiveJobsIndicator (070): imports belong to the jobs popup", () => {
  afterEach(() => {
    cleanup();
    jobs = [];
  });

  it("leaves an app-level import out of a source's list", () => {
    jobs = [
      {
        id: "import:wiki",
        kind: "import",
        state: "running",
        target: { type: "app" },
        label: "wiki",
        startedAt: 1000,
      },
    ];
    const { container } = render(<ActiveJobsIndicator sourceId="" />);
    expect(container.firstChild).toBeNull();
  });

  it("still lists a running query in its tray", () => {
    jobs = [runningJob("q1")];
    render(<ActiveJobsIndicator sourceId="s1" />);
    fireEvent.click(screen.getByRole("button", { name: /1 job/i }));
    expect(screen.getByText("@q1")).toBeTruthy();
  });
});

describe("ActiveJobsIndicator (130): a card waits two seconds", () => {
  afterEach(() => {
    cleanup();
    jobs = [];
    vi.useRealTimers();
  });

  it("shows a query that has run two seconds, and nothing before", () => {
    vi.useFakeTimers();
    jobs = [{ ...runningJob("q1"), startedAt: Date.now() }];
    const { container } = render(<ActiveJobsIndicator sourceId="s1" />);
    expect(container.firstChild).toBeNull();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByRole("button", { name: /1 job/i })).toBeTruthy();
  });
});
