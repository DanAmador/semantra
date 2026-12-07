// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useDockStore } from "@/features/scene/dock/dockStore";

import { DEMO_TOUR_SEQUENCE_ID } from "./demo/demoTour";
import { startDemoTour, useTourOffered } from "./TourInvitation";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useTourStore } from "./tourStore";

const offered = () => renderHook(() => useTourOffered()).result.current;

// The tour is offered as the palette's first row while the Scene is empty (semantra/quiet-scene/133);
// this is the gate behind that row and the start it runs.
describe("the tour's invitation", () => {
  beforeEach(() => {
    localStorage.clear();
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
    useTourStore.setState({ status: "idle", completedTourIds: [] });
  });

  afterEach(cleanup);

  it("is offered to someone new", () => {
    expect(offered()).toBe(true);
  });

  it("starts the tour", () => {
    act(() => startDemoTour());

    expect(useTourStore.getState().status).toBe("running");
    expect(useTourStore.getState().activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    // installDemoTour ran: the tour's sequence and its starter query exist.
    expect(useSequenceStore.getState().sequences.length).toBe(1);
    expect(useSequenceStore.getState().sequences[0].id).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  // v2 opened Scene Queries for its beat 4. No v3 beat points there, and an open
  // panel would sit over the left of the Scene the tour is showing.
  it("leaves the panels as they were", () => {
    act(() => startDemoTour());

    // Before the dock is ready an open would wait in `pending`: none does.
    expect(useDockStore.getState().pending).toEqual([]);
  });

  it("does not re-invite someone who already finished it", () => {
    useTourStore.setState({ completedTourIds: [DEMO_TOUR_SEQUENCE_ID] });
    expect(offered()).toBe(false);
  });

  // Gated on `status`, never on `activeSequenceId`: the store deliberately
  // leaves that set after a tour ends.
  it("is not offered while a tour is running", () => {
    useTourStore.setState({ status: "running", activeSequenceId: DEMO_TOUR_SEQUENCE_ID });
    expect(offered()).toBe(false);
  });

  it("is still offered when a stale activeSequenceId is left over from an abandoned tour", () => {
    useTourStore.setState({
      status: "idle",
      activeSequenceId: DEMO_TOUR_SEQUENCE_ID,
      completedTourIds: [],
    });
    expect(offered()).toBe(true);
  });

  // The tour imports the sample graph, which a host that serves no files cannot give it.
  it("is not offered inside a host", () => {
    const undoHost = setHost({ ...browserHost, kind: "obsidian" });
    try {
      expect(offered()).toBe(false);
    } finally {
      undoHost();
    }
  });
});
