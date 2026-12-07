// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEMO_TOUR_SEQUENCE_ID, LEGACY_DEMO_TOUR_SEQUENCE_IDS } from "./demo/demoTour";
import { useUpgradeStoredDemoTour } from "./useUpgradeStoredDemoTour";

import type { QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const staleTour = (): QuerySequence => ({
  id: LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]!,
  title: "How Semantra works",
  blocks: [1, 2, 3, 4, 5, 6].map((i) => ({
    id: `tour-b${i}`,
    enables: ["semantra:tour:starter-path"],
    narration: { title: `Old ${i}`, body: "v1" },
  })),
});

afterEach(cleanup);

// A returning visitor's stale tour must be upgraded at BOOT, not only when they
// click the invitation: with the old tour's query already on, the scene is not
// empty, so the invitation (inside SceneEmptyState) never even shows.
describe("useUpgradeStoredDemoTour", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
  });

  it("upgrades a stale tour that is already in the store when the scene mounts", () => {
    useSequenceStore.getState().setSequences([staleTour()], LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);

    renderHook(() => useUpgradeStoredDemoTour());

    expect(useSequenceStore.getState().sequences.map((s) => s.id)).toEqual([DEMO_TOUR_SEQUENCE_ID]);
  });

  // Hydration order is not guaranteed: the stored workspace can land after the
  // scene has mounted.
  it("upgrades a stale tour that arrives AFTER mount, from a workspace restore", () => {
    renderHook(() => useUpgradeStoredDemoTour());

    act(() => {
      useSequenceStore.getState().setSequences([staleTour()], LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);
    });

    expect(useSequenceStore.getState().sequences.map((s) => s.id)).toEqual([DEMO_TOUR_SEQUENCE_ID]);
  });

  it("stops listening on unmount", () => {
    const { unmount } = renderHook(() => useUpgradeStoredDemoTour());
    unmount();

    useSequenceStore.getState().setSequences([staleTour()], LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);

    expect(useSequenceStore.getState().sequences[0]!.id).toBe(LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);
  });
});
