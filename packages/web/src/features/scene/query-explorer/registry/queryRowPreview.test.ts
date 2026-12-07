import { describe, expect, it, vi } from "vitest";

const setPreview = vi.fn();
const clearPreview = vi.fn();

vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { graph: { hasEdge: () => false, forEachEdge: () => { throw new Error("stale graph"); } } } }) },
}));
vi.mock("@/entities/ontology/store/ontologyPreviewStore", () => ({
  useOntologyPreviewStore: { getState: () => ({ setPreview, clearPreview }) },
}));

import { createQueryRowPreview } from "./queryRowPreview";
import type { QueryListItem } from "./useQueryRegistry";

const item: QueryListItem = {
  id: "q", type: "named", badge: "pipeline", label: "People", summary: "",
  status: "done", count: 1, nodeIds: ["person-1"], enabled: true,
  canToggleEnabled: true, system: false, parentIds: [],
};

describe("query row hover preview", () => {
  it("cancels a pending clear when re-entered and clears after the final leave", () => {
    vi.useFakeTimers();
    const preview = createQueryRowPreview();
    preview.enter(item);
    preview.leave();
    preview.enter(item);
    vi.advanceTimersByTime(120);
    expect(setPreview).toHaveBeenCalledWith(["person-1"], []);
    expect(clearPreview).not.toHaveBeenCalled();
    preview.leave();
    vi.advanceTimersByTime(120);
    expect(clearPreview).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("still previews nodes when optional edge discovery fails", () => {
    vi.useFakeTimers();
    const preview = createQueryRowPreview();
    // The mocked graph intentionally has no usable edge iterator in this test.
    preview.enter(item);
    expect(setPreview).toHaveBeenCalledWith(["person-1"], []);
    vi.useRealTimers();
  });
});
