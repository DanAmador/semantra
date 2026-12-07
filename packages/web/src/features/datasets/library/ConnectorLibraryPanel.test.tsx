// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/scene/dock/panelCommands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/scene/dock/panelCommands")>();
  return { ...actual, closePanelById: vi.fn() };
});

import { ConnectorLibraryPanel } from "./ConnectorLibraryPanel";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { closePanelById } from "@/features/scene/dock/panelCommands";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

beforeEach(() => {
  vi.mocked(closePanelById).mockClear();
  useDatasetsDrawerStore.setState({
    open: true,
    face: "library",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
});

afterEach(cleanup);

describe("ConnectorLibraryPanel (R13)", () => {
  it("renders the library's groups, and Add data at the foot", () => {
    render(<ConnectorLibraryPanel />);
    expect(screen.getAllByRole("heading", { level: 3 }).length).toBeGreaterThan(0);
    expect(document.querySelector("[data-add-data-zone]")).not.toBeNull();
  });

  it("opens an entry's pane in the Panel's place (never beside), and closes the Panel through the seam", () => {
    render(<ConnectorLibraryPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Graphify" }));

    const pane = screen.getByRole("region", { name: "Graphify, in the Connector library" });
    expect(pane.getAttribute("data-pane")).toBe("push");
    expect(screen.queryByRole("dialog", { name: "Graphify, in the Connector library" })).toBeNull();

    fireEvent.click(within(pane).getByRole("button", { name: "Close Datasets" }));
    expect(closePanelById).toHaveBeenCalledWith("connector-library");
  });

  it("derives no first entry: with nothing picked it shows the list alone", () => {
    render(<ConnectorLibraryPanel />);
    expect(screen.queryByRole("region", { name: /in the Connector library$/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("forgets a pane whose entry left the library", () => {
    act(() => useDatasetsDrawerStore.getState().openEntry("gone-entry"));
    render(<ConnectorLibraryPanel />);
    expect(useDatasetsDrawerStore.getState().openedEntryId).toBeNull();
  });
});
