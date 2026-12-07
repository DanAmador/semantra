// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { RecordsTripNotice } from "./RecordsTripNotice";

import { useGraphStore } from "@/entities/brain/store";
import type { RecordRow } from "@/features/datasets/records/recordsModel";
import {
  isReturningTo,
  settleRecordsTrip,
  startRecordsTrip,
  useRecordsTripStore,
} from "@/features/datasets/records/recordsTrip";
import { clearSelection, selectEdge, selectNode } from "@/features/interaction/state/selectionActions";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

const session = useSceneSessionStore.getState();

const renderNotice = () =>
  render(
    <MemoryRouter>
      <RecordsTripNotice />
    </MemoryRouter>,
  );

const notice = () => screen.queryByRole("status")?.textContent ?? null;

/** Two plants of a made-up garden, and the link between them, in the Scene. */
const ROSE: RecordRow = { id: "garden:rose", name: "Rose", fields: {} };
const FERN: RecordRow = { id: "garden:fern", name: "Fern", fields: {} };
const SHADES: RecordRow = {
  id: "garden:rose-shades-fern",
  name: "Rose",
  ends: { from: { id: ROSE.id, name: "Rose" }, to: { id: FERN.id, name: "Fern" } },
  fields: {},
};

const plantGarden = () =>
  act(() =>
    useGraphStore.getState().ingest(
      {
        nodes: [
          { id: ROSE.id, label: "Rose", type: "Plant" },
          { id: FERN.id, label: "Fern", type: "Plant" },
        ],
        links: [{ id: SHADES.id, source: ROSE.id, target: FERN.id, type: "shades" }],
      },
      { sourceId: "garden:load" },
    ),
  );

/** A row of the garden's page, on its way to the Scene. */
const startTrip = (row: RecordRow = ROSE) =>
  startRecordsTrip({ sourceId: "garden", backTo: "/workspace/datasets/garden?kind=Plant&q=ro", row, table: "Plant", dataset: "Garden" });

/** The trip's row shown the Scene's way: selected, then the trip settled. */
const shown = (trip: number, row: RecordRow = ROSE) =>
  act(() => {
    if (row.ends) {
      selectNode([row.ends.from.id, row.ends.to.id], "replace");
      selectEdge(row.id, "replace");
    } else selectNode(row.id, "replace");
    settleRecordsTrip(trip, { shown: true });
  });

beforeEach(() => {
  useRecordsTripStore.setState({ trip: null });
  useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: true });
  useGraphStore.getState().resetScene();
  clearSelection();
});

afterEach(() => {
  cleanup();
  useSceneSessionStore.setState(session, true);
});

// #205: the Scene's notice slot, after a row of a Dataset's page was shown there.
describe("RecordsTripNotice", () => {
  it("says the row is on its way, then what is selected and framed and where it came from, with the way back", async () => {
    await plantGarden();
    const trip = startTrip();
    renderNotice();
    expect(notice()).toContain("Showing Rose in the Scene…");
    shown(trip);
    expect(notice()).toContain("Rose is selected and framed. It came from the Plant table of Garden.");
    expect(screen.getByRole("link", { name: "Back to its records" }).getAttribute("href")).toBe(
      "/workspace/datasets/garden?kind=Plant&q=ro",
    );
  });

  it("names a link by both its ends, and says why a row could not be shown until the Scene is left", async () => {
    await plantGarden();
    const trip = startTrip(SHADES);
    renderNotice();
    shown(trip, SHADES);
    expect(notice()).toContain("The link from Rose to Fern is selected and framed.");
    act(() => settleRecordsTrip(trip, { shown: false, why: "Rose, Fern did not come into view in the Scene." }));
    expect(notice()).toContain("Rose, Fern did not come into view in the Scene.");
    act(() => useSceneSessionStore.setState({ sceneVisible: false }));
    act(() => useSceneSessionStore.setState({ sceneVisible: true }));
    expect(notice()).toBeNull();
    expect(useRecordsTripStore.getState().trip).toBeNull();
  });

  it("keeps quiet about a trip another one replaced", () => {
    const first = startTrip(ROSE);
    startTrip(FERN);
    renderNotice();
    act(() => settleRecordsTrip(first, { shown: true }));
    expect(notice()).toContain("Showing Fern in the Scene…");
  });

  // #205 review: the notice outlived the selection it describes.
  it.each([
    ["another node is selected", () => selectNode(FERN.id, "replace")],
    ["the selection is cleared", () => clearSelection()],
    ["the node is hidden", () => useGraphStore.getState().brain.graph.setNodeAttribute(ROSE.id, "active", false)],
    ["the Dataset is gone from the Scene", () => useGraphStore.getState().resetScene()],
  ])("goes, for good, once %s", async (_what, change) => {
    await plantGarden();
    const trip = startTrip();
    renderNotice();
    shown(trip);
    expect(notice()).toContain("Rose is selected and framed");
    act(() => change());
    // The Scene is read again a frame after it changes.
    await waitFor(() => expect(notice()).toBeNull());
    expect(useRecordsTripStore.getState().trip).toBeNull();
    // Leaving the Scene and coming back does not bring it back.
    act(() => useSceneSessionStore.setState({ sceneVisible: false }));
    act(() => useSceneSessionStore.setState({ sceneVisible: true }));
    expect(notice()).toBeNull();
  });

  it("stays while the selection holds, the Scene left and shown again", async () => {
    await plantGarden();
    const trip = startTrip();
    renderNotice();
    shown(trip);
    act(() => useSceneSessionStore.setState({ sceneVisible: false }));
    expect(notice()).toBeNull();
    act(() => useSceneSessionStore.setState({ sceneVisible: true }));
    expect(notice()).toContain("Rose is selected and framed");
  });

  it("marks the trip as a way back on a plain click only, and ends it when dismissed", async () => {
    await plantGarden();
    const trip = startTrip();
    renderNotice();
    shown(trip);
    // Opened in another tab: this tab's trip is left as it was.
    fireEvent.click(screen.getByRole("link", { name: "Back to its records" }), { metaKey: true });
    expect(isReturningTo("garden")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss this notice" }));
    expect(useRecordsTripStore.getState().trip).toBeNull();
    expect(notice()).toBeNull();

    const again = startTrip();
    shown(again);
    fireEvent.click(screen.getByRole("link", { name: "Back to its records" }));
    expect(isReturningTo("garden")).toBe(true);
    expect(isReturningTo("elsewhere")).toBe(false);
  });

  it("shows only while the Scene does", () => {
    startTrip();
    useSceneSessionStore.setState({ sceneVisible: false });
    renderNotice();
    expect(notice()).toBeNull();
    act(() => useSceneSessionStore.setState({ sceneVisible: true }));
    expect(notice()).toContain("Showing Rose in the Scene…");
  });
});
