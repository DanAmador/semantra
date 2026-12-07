// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  trustGraphStatus: vi.fn(),
  listCollections: vi.fn(),
  saveCollection: vi.fn(),
  fetchCollectionState: vi.fn(),
  addDocument: vi.fn(),
}));
vi.mock("@/entities/query/lib/trustgraphConnector/api", () => api);

const scene = vi.hoisted(() => ({ addCollectionToScene: vi.fn() }));
vi.mock("../addCollectionToScene", () => scene);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { TRUSTGRAPH_COPY } from "../trustgraphCopy";

import { TrustGraphConnectPane } from "./TrustGraphConnectPane";

import type { ConnectorEntry } from "@/entities/query/model/connectorEntries";

const ENTRY = {
  id: "trustgraph",
  name: "TrustGraph",
  kind: "official",
  takes: { kind: "connect" },
  working: { by: "fetching", connectorId: "trustgraph" },
} satisfies ConnectorEntry;

const REACHABLE = { reachable: true, flow: "default", flowReady: true };
const NOTES = { id: "field-notes", name: "Field notes", description: "" };

const renderPane = () => render(<TrustGraphConnectPane entry={ENTRY} />);

describe("TrustGraphConnectPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchCollectionState.mockResolvedValue({ documents: [], facts: 0, extracting: false });
  });
  afterEach(cleanup);

  it("says TrustGraph is not running when the server cannot reach it, and asks for no collections", async () => {
    api.trustGraphStatus.mockResolvedValue({ ...REACHABLE, reachable: false, flowReady: false });
    renderPane();
    expect(screen.getByText(TRUSTGRAPH_COPY.checking)).toBeTruthy();
    expect(await screen.findByText(TRUSTGRAPH_COPY.unreachable)).toBeTruthy();
    expect(api.listCollections).not.toHaveBeenCalled();
  });

  it("says the same when the status call itself fails", async () => {
    api.trustGraphStatus.mockRejectedValue(new Error("TrustGraph cannot be reached."));
    renderPane();
    expect(await screen.findByText(TRUSTGRAPH_COPY.unreachable)).toBeTruthy();
  });

  it("lists the collections once TrustGraph answers", async () => {
    api.trustGraphStatus.mockResolvedValue(REACHABLE);
    api.listCollections.mockResolvedValue([NOTES, { id: "board-papers", name: "Board papers", description: "" }]);
    renderPane();
    expect(await screen.findByText(TRUSTGRAPH_COPY.collections)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Field notes" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Board papers" })).toBeTruthy();
    expect(screen.queryByText(TRUSTGRAPH_COPY.noCollections)).toBeNull();
  });

  it("makes a collection under its name in lowercase with dashes, and opens it", async () => {
    api.trustGraphStatus.mockResolvedValue(REACHABLE);
    api.listCollections.mockResolvedValue([]);
    api.saveCollection.mockResolvedValue(NOTES);
    renderPane();
    expect(await screen.findByText(TRUSTGRAPH_COPY.noCollections)).toBeTruthy();

    const name = screen.getByRole("textbox", { name: TRUSTGRAPH_COPY.newCollection });
    fireEvent.change(name, { target: { value: "  Field Notes  " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: TRUSTGRAPH_COPY.make }));
    });

    expect(api.saveCollection).toHaveBeenCalledWith("field-notes", "Field Notes");
    const opened = await screen.findByRole("button", { name: "Field notes" });
    expect(opened.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(api.fetchCollectionState).toHaveBeenCalledWith("field-notes"));
    expect((name as HTMLInputElement).value).toBe("");
  });

  it("does not make a collection whose name has no letter or digit, or that is already there", async () => {
    api.trustGraphStatus.mockResolvedValue(REACHABLE);
    api.listCollections.mockResolvedValue([NOTES]);
    renderPane();
    const name = await screen.findByRole("textbox", { name: TRUSTGRAPH_COPY.newCollection });

    fireEvent.change(name, { target: { value: "!!!" } });
    fireEvent.click(screen.getByRole("button", { name: TRUSTGRAPH_COPY.make }));
    expect(screen.getByRole("alert").textContent).toBe(TRUSTGRAPH_COPY.nameNeeded);

    fireEvent.change(name, { target: { value: "Field notes" } });
    fireEvent.click(screen.getByRole("button", { name: TRUSTGRAPH_COPY.make }));
    expect(screen.getByRole("alert").textContent).toBe("There is already a collection called Field notes.");
    expect(api.saveCollection).not.toHaveBeenCalled();
  });
});
