// @vitest-environment jsdom
import { cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceMenu } from "./WorkspaceMenu";

import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { useDatasetsDrawerStore , DATASETS_BUTTON_ID } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";
import { anchorSelector } from "@/features/tour/tourAnchors";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { createHostValue } from "@/shared/host/hostPort";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const opened = vi.hoisted(() => ({ open: vi.fn(), close: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/scene/dock/panelCommands")>()),
  openPanel: opened.open,
  closePanelById: opened.close,
}));

const attached = vi.hoisted(() => ({ sources: new Map<string, unknown>() }));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: (selector: (s: unknown) => unknown) => selector({ attachedSources: attached.sources }),
}));
const authState = vi.hoisted(() => ({ session: null as null }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: authState.session, loading: false }) }));
vi.mock("@/features/scene/saved/SaveWorkspaceDialog", () => ({
  SaveWorkspaceDialog: () => <div role="dialog" aria-label="Save this Workspace" />,
}));

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const source = (sourceId: string, sourceName: string, connectorId: string) =>
  [sourceId, { sourceId, sourceName, connectorId, status: "loaded", spawnedKinds: new Set() }] as const;

const inScene = (counts: Record<string, number>) =>
  useGraphStore.setState({
    sourceIndex: new Map(
      Object.entries(counts).map(([sourceId, count]) => [
        `${sourceId}:load`,
        new Set(Array.from({ length: count }, (_, index) => `${sourceId}-n${index}`)),
      ]),
    ),
  });

const threeDatasets = () => {
  attached.sources = new Map([
    source("imported-engine", "1-CylinderEngine 6", "imported"),
    source("wd-1", "Wikidata", "wikidata"),
    source("imported-notes", "My notes", "imported"),
  ]);
  inScene({ "imported-engine": 71, "wd-1": 6, "imported-notes": 3 });
};

const trigger = () => screen.getByRole("button", { name: "Workspace menu" });
const openMenu = () => {
  fireEvent.click(trigger());
  return screen.getByRole("dialog", { name: "Workspace menu" });
};

/** Ticket quiet-scene/132: the strip's Datasets, Save and Workspace overview, and the dataset chips, in one menu. */
describe("WorkspaceMenu", () => {
  beforeEach(() => {
    opened.open.mockClear();
    opened.close.mockClear();
    useDockStore.setState({ api: null, openPanelIds: [], visiblePanelIds: [], pending: [] });
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
    useDatasetsDrawerStore.setState({ open: false, face: "scene", openedSourceId: null });
  });
  afterEach(() => {
    cleanup();
    attached.sources = new Map();
    useGraphStore.setState({ sourceIndex: new Map(), edgeSourceIndex: new Map() });
    useDockStore.setState({ api: null, openPanelIds: [], visiblePanelIds: [], pending: [] });
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
  });

  it("is one button: the brand mark, the Workspace and its state, and a chevron; the tour's datasets anchor and the Datasets focus id", () => {
    const { container } = render(<WorkspaceMenu />);
    const button = trigger();
    expect(button.textContent).toMatch(/^Workspace · Not saved/);
    expect(button.querySelector("svg")).toBeTruthy();
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button.id).toBe(DATASETS_BUTTON_ID);
    expect(document.querySelector(anchorSelector("datasets"))).toBe(button);
    // No em dash in anything it says.
    expect(container.textContent).not.toContain("—");
    expect(container.innerHTML).not.toMatch(/(title|aria-label)="[^"]*—/);
  });

  it("holds Datasets, Save and the Workspace overview, and no Semantra word, Scene Queries or Timeline button", () => {
    render(<WorkspaceMenu />);
    const menu = openMenu();
    expect(within(menu).getByRole("button", { name: "Datasets" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: "Save" })).toBeTruthy();
    const overview = within(menu).getByRole("link", { name: "Workspace overview" });
    expect(overview.getAttribute("href")).toBe("/workspace");
    expect(screen.queryByText("Semantra")).toBeNull();
    expect(within(menu).queryByRole("button", { name: "Scene Queries" })).toBeNull();
    expect(within(menu).queryByRole("button", { name: "Timeline" })).toBeNull();
  });

  it("opens the Datasets Panel from its row, pressed while the Panel is on screen, and closes the menu", () => {
    render(<WorkspaceMenu />);
    fireEvent.click(within(openMenu()).getByRole("button", { name: "Datasets" }));
    // Through the seam: before the layout is ready, the open waits.
    expect(useDockStore.getState().pending).toEqual(["datasets"]);
    expect(screen.queryByRole("dialog", { name: "Workspace menu" })).toBeNull();
  });

  it("follows the Datasets Panel being on screen, and closes it from the same row", () => {
    const close = vi.fn();
    const panel = { api: { isVisible: true, location: { type: "grid" }, close }, group: { api: { isCollapsed: () => false } } };
    useDockStore.setState({
      api: { getPanel: (id: string) => (id === "datasets" ? panel : undefined) } as never,
      openPanelIds: ["datasets"],
      visiblePanelIds: ["datasets"],
    });
    render(<WorkspaceMenu />);
    const row = within(openMenu()).getByRole("button", { name: "Datasets" });
    expect(row.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(row);
    expect(close).toHaveBeenCalledTimes(1);
  });

  // F2: open is not shown. A Datasets tab behind another, folded in Thin, or in a sheet swiped down
  // comes to the front on one click; it was closed.
  it("brings an open Datasets Panel that is not on screen to the front instead of closing it", () => {
    usePhoneSheetStore.setState({ mounted: true, shown: false, tabs: ["datasets"], active: "datasets" });
    render(<WorkspaceMenu />);
    const row = within(openMenu()).getByRole("button", { name: "Datasets" });
    expect(row.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(row);
    expect(usePhoneSheetStore.getState()).toMatchObject({ shown: true, tabs: ["datasets"], active: "datasets" });
    expect(opened.close).not.toHaveBeenCalled();
  });

  it("lists the Datasets in the Scene (the first two), each opening in the Datasets Panel", () => {
    threeDatasets();
    render(<WorkspaceMenu />);
    const menu = openMenu();
    const engine = within(menu).getByRole("button", { name: "1-CylinderEngine 6" });
    expect(within(menu).getByRole("button", { name: "Wikidata, live" })).toBeTruthy();
    expect(within(menu).queryByRole("button", { name: /My notes/ })).toBeNull();
    fireEvent.click(engine);
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: "imported-engine" });
    expect(screen.queryByRole("dialog", { name: "Workspace menu" })).toBeNull();
  });

  it("opens the Save dialog from Save when nobody is signed in (#219)", () => {
    render(<WorkspaceMenu />);
    fireEvent.click(within(openMenu()).getByRole("button", { name: "Save" }));
    expect(screen.getByRole("dialog", { name: "Save this Workspace" })).toBeTruthy();
  });

  it("leads to the Workspace overview from its link row, closing the menu", () => {
    render(<WorkspaceMenu />);
    fireEvent.click(within(openMenu()).getByRole("link", { name: "Workspace overview" }));
    expect(screen.queryByRole("dialog", { name: "Workspace menu" })).toBeNull();
  });

  // The name shows from `name` (36.5 rem); below it the mark alone is the button, still named.
  it("shows the name from 36.5 rem, and the mark alone below it", () => {
    render(
      <SceneFitProvider value={fitForWidth(36.4)}>
        <WorkspaceMenu />
      </SceneFitProvider>,
    );
    expect(trigger().textContent).toBe("");
    expect(trigger().getAttribute("aria-label")).toBe("Workspace menu");
    // Ticket 207: no room for words, so the saved state is a dot, and the title says it in words.
    expect(trigger().querySelector("[data-saved-dot]")?.getAttribute("data-saved-dot")).toBe("unsaved");
    expect(trigger().getAttribute("title")).toContain("Not saved");
    cleanup();
    render(
      <SceneFitProvider value={fitForWidth(36.5)}>
        <WorkspaceMenu />
      </SceneFitProvider>,
    );
    expect(trigger().textContent).toContain("Workspace");
  });

  // ui-audit/363: in Obsidian show the vault's name in place of "Workspace · Not saved".
  it("shows the vault's name and no Not saved in Obsidian, from host.vaultName or the vault snapshot (ui-audit/363)", () => {
    const restoreHost = setHost({ ...browserHost, kind: "obsidian", preferredLayout: "thin", vaultName: "Second Brain" });
    try {
      const { container } = render(<WorkspaceMenu />);
      const button = screen.getByRole("button", { name: "Second Brain menu" });
      expect(button.textContent).toBe("Second Brain");
      expect(button.textContent).not.toContain("Workspace");
      expect(button.textContent).not.toContain("Not saved");
      expect(button.getAttribute("title")).toContain("Second Brain");
      expect(button.getAttribute("title")).not.toContain("Not saved");
      expect(container.textContent).not.toContain("Not saved");

      // Below 36.5 rem: no unsaved dot and no Not saved in the title.
      cleanup();
      render(
        <SceneFitProvider value={fitForWidth(20)}>
          <WorkspaceMenu />
        </SceneFitProvider>,
      );
      const narrow = screen.getByRole("button", { name: "Second Brain menu" });
      expect(narrow.querySelector("[data-saved-dot]")).toBeNull();
      expect(narrow.getAttribute("title")).toContain("Second Brain");
      expect(narrow.getAttribute("title")).not.toContain("Not saved");
    } finally {
      restoreHost();
    }

    // Falls back to vault snapshot's name when vaultName is not set directly.
    const vault = createHostValue({ name: "Field Notes", notes: [] });
    const restoreSnapshot = setHost({ ...browserHost, kind: "obsidian", preferredLayout: "thin", vault });
    try {
      cleanup();
      render(<WorkspaceMenu />);
      const button = screen.getByRole("button", { name: "Field Notes menu" });
      expect(button.textContent).toBe("Field Notes");
      expect(button.textContent).not.toContain("Not saved");
    } finally {
      restoreSnapshot();
    }
  });
});
