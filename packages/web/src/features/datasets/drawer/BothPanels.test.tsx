// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DatasetsFace, LibraryFaceBody } from "./DatasetsDrawer";
import { useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { DatasetsPanel } from "./DatasetsPanel";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { ConnectorLibraryPanel } from "@/features/datasets/library/ConnectorLibraryPanel";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const Both = () => (
  <>
    <div data-testid="datasets">
      <DatasetsPanel />
    </div>
    <div data-testid="library">
      <ConnectorLibraryPanel />
    </div>
  </>
);

const inPanel = (testId: string) => within(screen.getByTestId(testId));

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useDatasetsDrawerStore.setState({
    open: true,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
  act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
});

afterEach(cleanup);

describe("both drawer Panels open together", () => {
  it("gives each pane its own id", () => {
    render(<Both />);
    fireEvent.click(inPanel("datasets").getByRole("button", { name: /^Wikidata / }));
    fireEvent.click(inPanel("library").getByRole("button", { name: "Graphify" }));

    const datasetsPane = inPanel("datasets").getByRole("region", { name: "Wikidata, in the Scene" });
    const libraryPane = inPanel("library").getByRole("region", { name: "Graphify, in the Connector library" });
    expect(datasetsPane.id).not.toBe(libraryPane.id);
    expect(document.querySelectorAll(`[id="${datasetsPane.id}"]`)).toHaveLength(1);
  });

  it("points an opened row at its own pane's id (a pane beside its list keeps the row in view)", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const side = { mode: "side", left: null, width: null } as const;
    render(
      <>
        <DatasetsFace placement={side} onClose={() => {}} paneHost={host} paneId="pane-of-datasets" />
        <LibraryFaceBody placement={side} onClose={() => {}} paneHost={host} paneId="pane-of-library" />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Wikidata / }));
    fireEvent.click(screen.getByRole("button", { name: "Graphify" }));
    expect(screen.getByRole("button", { name: /^Wikidata / }).getAttribute("aria-controls")).toBe("pane-of-datasets");
    expect(screen.getByRole("button", { name: "Graphify" }).getAttribute("aria-controls")).toBe("pane-of-library");
    expect(screen.getByRole("dialog", { name: "Wikidata, in the Scene" }).id).toBe("pane-of-datasets");
    expect(screen.getByRole("dialog", { name: "Graphify, in the Connector library" }).id).toBe("pane-of-library");
    host.remove();
  });

  it("takes the keyboard to the pane of the pick, never to the other Panel's pane", () => {
    render(<Both />);
    fireEvent.click(inPanel("datasets").getByRole("button", { name: /^Wikidata / }));
    const datasetsPane = inPanel("datasets").getByRole("region", { name: "Wikidata, in the Scene" });
    expect(document.activeElement).toBe(datasetsPane);

    // A pick in the Library Panel: focus goes to its pane, not back to the Datasets pane.
    fireEvent.click(inPanel("library").getByRole("button", { name: "Graphify" }));
    const libraryPane = inPanel("library").getByRole("region", { name: "Graphify, in the Connector library" });
    expect(document.activeElement).toBe(libraryPane);

    // And the reverse: a Dataset pick does not pull focus into the Library's pane.
    fireEvent.click(within(datasetsPane).getByRole("button", { name: "Back to In the Scene" }));
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(inPanel("datasets").getByRole("button", { name: /^Wikidata / }));
    expect(document.activeElement).toBe(inPanel("datasets").getByRole("region", { name: "Wikidata, in the Scene" }));
  });

  // Both Panels stay mounted, so the link keeps focus in the Library Panel unless the Dataset's link
  // counts as a pick (`openDataset` bumps `picks`): then the Datasets face takes it to its pane.
  it("takes the keyboard to the Datasets pane from a Dataset's link in a Connector library entry", () => {
    render(<Both />);
    fireEvent.click(inPanel("library").getByRole("button", { name: "Wikidata" }));
    const entry = inPanel("library").getByRole("region", { name: "Wikidata, in the Connector library" });
    const link = within(entry.querySelector("[data-entry-datasets]") as HTMLElement).getByRole("button", { name: "Wikidata" });
    link.focus();
    fireEvent.click(link);

    const datasetsPane = inPanel("datasets").getByRole("region", { name: "Wikidata, in the Scene" });
    expect(document.activeElement).toBe(datasetsPane);
  });
});
