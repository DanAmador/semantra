import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jobRuntime } from "./jobRuntime";
import { IMPORTS_SOURCE_ID, TERMINAL_JOB_TTL_MS, useLocalJobStore } from "./useLocalJobStore";

const jobOf = (id: string) => useLocalJobStore.getState().jobs[id];

describe("jobRuntime: an import, app-level (070)", () => {
  beforeEach(() => {
    useLocalJobStore.getState().clearAll();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    useLocalJobStore.getState().clearAll();
  });

  it("starts with no source, under the one source imports share, and keeps its label", () => {
    const id = jobRuntime.start({ kind: "import", label: "wiki" });
    expect(jobOf(id)).toMatchObject({
      type: "import",
      label: "wiki",
      status: "running",
      scope: { kind: "source", sourceId: IMPORTS_SOURCE_ID },
    });
  });

  it("reports progress into the running job", () => {
    const id = jobRuntime.start({ kind: "import", label: "wiki" });
    jobRuntime.progress(id, { completed: 2, total: 10, message: "2 of 10 notes" });
    expect(jobOf(id)?.progress).toEqual({ completed: 2, total: 10, message: "2 of 10 notes" });
    jobRuntime.progress(id, null);
    expect(jobOf(id)?.progress).toBeUndefined();
  });

  it("finishes as succeeded with the count of Datasets and nodes, and a note beside it", () => {
    const id = jobRuntime.start({ kind: "import", label: "wiki" });
    jobRuntime.progress(id, { completed: 2, total: 10 });
    jobRuntime.finish(id, { status: "succeeded", count: { datasetsCount: 1, nodesCount: 40 }, note: "3 files were left out." });
    expect(jobOf(id)).toMatchObject({
      status: "succeeded",
      result: { datasetsCount: 1, nodesCount: 40 },
      note: "3 files were left out.",
    });
    expect(jobOf(id)?.progress).toBeUndefined();
  });

  it("finishes as failed with the error", () => {
    const id = jobRuntime.start({ kind: "import", label: "wiki" });
    jobRuntime.finish(id, { status: "failed", error: "No notes were found in wiki." });
    expect(jobOf(id)).toMatchObject({ status: "failed", error: { message: "No notes were found in wiki." } });
  });

  it("clears an import that came in cleanly after the grace window", () => {
    const id = jobRuntime.start({ kind: "import", label: "wiki" });
    jobRuntime.finish(id, { status: "succeeded", count: { datasetsCount: 1 } });
    vi.advanceTimersByTime(TERMINAL_JOB_TTL_MS + 1);
    expect(jobOf(id)).toBeUndefined();
  });

  it("keeps a failed import, or one with a note, until it is dismissed", () => {
    const failed = jobRuntime.start({ kind: "import", label: "void" });
    jobRuntime.finish(failed, { status: "failed", error: "No notes were found in void." });
    const noted = jobRuntime.start({ kind: "import", label: "repo" });
    jobRuntime.finish(noted, { status: "succeeded", count: { datasetsCount: 1 }, note: "1 file was left out." });

    vi.advanceTimersByTime(TERMINAL_JOB_TTL_MS * 3);
    expect(jobOf(failed)?.status).toBe("failed");
    expect(jobOf(noted)?.status).toBe("succeeded");

    jobRuntime.dismiss(failed);
    jobRuntime.dismiss(noted);
    expect(jobOf(failed)).toBeUndefined();
    expect(jobOf(noted)).toBeUndefined();
  });

  it("still clears a failed source job after the grace window, as before", () => {
    const id = jobRuntime.start({ kind: "wikidata:seed", label: "Seed", sourceId: "s1" });
    jobRuntime.finish(id, { status: "failed", error: "boom" });
    vi.advanceTimersByTime(TERMINAL_JOB_TTL_MS + 1);
    expect(jobOf(id)).toBeUndefined();
  });
});
