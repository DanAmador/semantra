import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TERMINAL_JOB_TTL_MS, useLocalJobStore } from "./useLocalJobStore";

describe("useLocalJobStore — terminal-job TTL sweep (DX22a)", () => {
  beforeEach(() => {
    useLocalJobStore.getState().clearAll();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    useLocalJobStore.getState().clearAll();
  });

  it("removes a FAILED job after the grace window so it can leave the pill", () => {
    const id = useLocalJobStore.getState().startJob({
      kind: "wikidata:seed",
      label: "Seed",
      sourceId: "s1",
    });
    useLocalJobStore.getState().failJob(id, "boom");

    // Still visible immediately after failing, the user sees the outcome.
    expect(useLocalJobStore.getState().jobs[id]?.status).toBe("failed");

    vi.advanceTimersByTime(TERMINAL_JOB_TTL_MS + 1);
    expect(useLocalJobStore.getState().jobs[id]).toBeUndefined();
  });

  it("removes a SUCCEEDED job after the grace window", () => {
    const id = useLocalJobStore.getState().startJob({
      kind: "wikidata:expand",
      label: "Expand",
      sourceId: "s1",
    });
    useLocalJobStore.getState().succeedJob(id);

    vi.advanceTimersByTime(TERMINAL_JOB_TTL_MS + 1);
    expect(useLocalJobStore.getState().jobs[id]).toBeUndefined();
  });

  it("does not sweep a job that was re-run (reused id) before the window elapsed", () => {
    const id = "wikidata:seed:reused";
    useLocalJobStore.getState().startJob({
      id,
      kind: "wikidata:seed",
      label: "Seed",
      sourceId: "s1",
    });
    useLocalJobStore.getState().failJob(id, "boom");

    // A re-run reuses the id and is running again before the sweep fires.
    vi.advanceTimersByTime(TERMINAL_JOB_TTL_MS - 100);
    useLocalJobStore.getState().startJob({
      id,
      kind: "wikidata:seed",
      label: "Seed",
      sourceId: "s1",
    });

    vi.advanceTimersByTime(200);
    // The re-run must survive; the stale sweep only removes the SAME terminal job.
    expect(useLocalJobStore.getState().jobs[id]?.status).toBe("running");
  });
});
