// @vitest-environment jsdom
import { cleanup, fireEvent, render as renderUi, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

import { ViewMenu } from "./ViewMenu";

import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useAmbientStore } from "@/features/scene/camera/ambient/ambientStore";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";
import { anchorSelector } from "@/features/tour/tourAnchors";
import { useDevModeStore } from "@/shared/config/devMode";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useLabelStore } from "@/shared/store/labelStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";

const initial = {
  camera: useCameraControlsStore.getState(),
  labels: useLabelStore.getState(),
  sheet: usePhoneSheetStore.getState(),
  config: useSimulationConfigStore.getState(),
  viewport: useViewportControlsStore.getState(),
  ambient: useAmbientStore.getState(),
};

// The menu's Settings row is a router link (#178), so every render sits in a router.
const render = (ui: ReactElement) => renderUi(<MemoryRouter>{ui}</MemoryRouter>);

const openMenu = () => {
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  return screen.getByRole("dialog", { name: "View options" });
};

describe("View menu (#83, slimmed after the owner's S1 review)", () => {
  beforeEach(() => {
    useDevModeStore.setState({ devMode: false });
    // The field of view slider (Radix) measures itself; jsdom has no ResizeObserver.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useCameraControlsStore.setState(initial.camera, true);
    useLabelStore.setState(initial.labels, true);
    usePhoneSheetStore.setState(initial.sheet, true);
    useSimulationConfigStore.setState(initial.config, true);
    useViewportControlsStore.setState(initial.viewport, true);
    useAmbientStore.setState(initial.ambient, true);
    useNamedQueryStore.getState().clear();
  });

  it("holds only how the scene looks and Settings: no Arrangement, no Panels, no Motion", () => {
    render(<ViewMenu />);
    const menu = openMenu();
    expect(within(menu).getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(["View"]);
    expect(within(menu).queryByRole("region", { name: "Motion" })).toBeNull();
    expect(within(menu).queryByRole("switch", { name: "Orbit" })).toBeNull();
    // 3D and Depth are one switch each; Follow graph, Link labels, Path labels and Highlight are cut (165).
    expect(within(menu).getByRole("switch", { name: "3D" })).toBeTruthy();
    expect(within(menu).getByRole("switch", { name: "Depth" })).toBeTruthy();
    for (const name of ["Follow graph", "Link labels", "Path labels"]) {
      expect(within(menu).queryByRole("switch", { name })).toBeNull();
    }
    expect(within(menu).queryByRole("radiogroup", { name: "Highlight on hover" })).toBeNull();
    // Capture block is in the right-click menu and the Inspector (164); the Blueprint is a toolbar button (163).
    expect(within(menu).queryByRole("switch", { name: "Blueprint" })).toBeNull();
    expect(within(menu).queryByRole("button", { name: "Capture block" })).toBeNull();
    // Territories follow the Outline Grouping now (#124); the Grouping line is their switch.
    expect(within(menu).queryByRole("switch", { name: "Territories" })).toBeNull();
    expect(within(menu).queryByRole("switch", { name: "Show the sequence filmstrip" })).toBeNull();
    // The Arrangement and the Panels list moved to the corner (ui-audit/228).
    expect(within(menu).queryByRole("list", { name: "Panels" })).toBeNull();
  });

  // Ticket quiet-scene/132: 2D/3D, Blueprint, Capture and Labels are View's rows at every width; the
  // overflow has no Mode row any more.
  it.each([17.25, 30, 90])("has the same rows, with 2D/3D and no Mode row, at %s rem", (rem) => {
    render(
      <SceneFitProvider value={fitForWidth(rem)}>
        <ViewMenu />
      </SceneFitProvider>,
    );
    const menu = openMenu();
    expect(within(menu).queryByRole("region", { name: "Actions" })).toBeNull();
    expect(within(menu).queryByRole("radiogroup", { name: "Mode" })).toBeNull();
    expect(within(menu).getByRole("switch", { name: "3D" })).toBeTruthy();
    expect(within(menu).getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(["View"]);
  });

  it("switches between 2D and 3D from one switch", () => {
    render(<ViewMenu />);
    const toggle = within(openMenu()).getByRole("switch", { name: "3D" });
    fireEvent.click(toggle);
    expect(useSimulationConfigStore.getState().dimensionality).toBe(2);
    fireEvent.click(toggle);
    expect(useSimulationConfigStore.getState().dimensionality).toBe(3);
  });

  it("keeps the camera's Depth/Flat separate from 2D/3D: the two settings do not move each other", () => {
    render(<ViewMenu />);
    const menu = openMenu();
    const before = useSimulationConfigStore.getState().cameraProjection;
    fireEvent.click(within(menu).getByRole("switch", { name: "3D" }));
    expect(useSimulationConfigStore.getState().cameraProjection).toBe(before);
  });

  it("no longer lists the Blueprint or names the tour's blueprint anchor (the toolbar button does, 163)", () => {
    render(<ViewMenu />);
    expect(document.querySelector(anchorSelector("blueprint-toggle"))).toBeNull();
    expect(within(openMenu()).queryByRole("switch", { name: "Blueprint" })).toBeNull();
  });

  it("no longer carries the layout presets or pause (they are back in their corner)", () => {
    render(<ViewMenu />);
    const menu = openMenu();
    expect(within(menu).queryByRole("radiogroup", { name: "Simulation mode" })).toBeNull();
    expect(within(menu).queryByRole("button", { name: /simulation/i })).toBeNull();
  });

  it("uses short row labels with no descriptions under them", () => {
    render(<ViewMenu />);
    const menu = openMenu();
    const labels = [...menu.querySelectorAll("label, section > div span")]
      .map((el) => el.textContent?.trim() ?? "")
      .filter(Boolean);
    for (const label of labels) expect(label.split(" ").length).toBeLessThanOrEqual(3);
  });

  it("switches the camera between Depth and Flat from one switch", () => {
    useSimulationConfigStore.getState().setCameraProjection("perspective");
    render(<ViewMenu />);
    const toggle = within(openMenu()).getByRole("switch", { name: "Depth" });
    fireEvent.click(toggle);
    expect(useSimulationConfigStore.getState().cameraProjection).toBe("orthographic");
    fireEvent.click(toggle);
    expect(useSimulationConfigStore.getState().cameraProjection).toBe("perspective");
  });

  it("shows the field of view only for the depth camera, as a named slider", () => {
    useSimulationConfigStore.getState().setCameraProjection("perspective");
    render(<ViewMenu />);
    let menu = openMenu();
    expect(within(menu).getByText("Field of view")).toBeTruthy();
    expect(within(menu).getByRole("slider", { name: "Field of view" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("switch", { name: "Depth" }));
    menu = screen.getByRole("dialog", { name: "View options" });
    expect(within(menu).queryByText("Field of view")).toBeNull();
  });

  it("shows a hovered link's name from the start, and hovers both ways", () => {
    expect(useLabelStore.getState().showEdgeLabelsOnHover).toBe(true);
    useViewportControlsStore.getState().hydrate({ hoverHighlightDirection: "out", power: false });
    expect(useViewportControlsStore.getState().hoverHighlightDirection).toBe("both");
  });

  it("no longer offers the territory reach, which moved to the Group menu (scene-ux R18)", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    render(<ViewMenu />);
    expect(within(openMenu()).queryByRole("slider", { name: "Territory reach" })).toBeNull();
  });

  // The theme left the toolbar for Settings (#178); this row is the way there from the Scene.
  it("opens Settings from its last row, at every width, and closes on the way", () => {
    // The Scene stays mounted behind Settings, so the menu must close itself.
    renderUi(
      <MemoryRouter initialEntries={["/scene"]}>
        <ViewMenu />
        <Routes>
          <Route path="/settings" element={<p>Settings page</p>} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>,
    );
    const link = within(openMenu()).getByRole("link", { name: "Settings" });
    expect(link.closest(".md\\:hidden")).toBeNull();

    fireEvent.click(link);
    expect(screen.getByText("Settings page")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "View options" })).toBeNull();
  });

  // obsidian-launch 315: Obsidian has its own settings, and they are the only ones there.
  it("opens the host's own settings from the last row where the host has them, with no link to the page", () => {
    const openSettings = vi.fn();
    const undo = setHost({ ...browserHost, kind: "obsidian", openSettings });
    try {
      render(<ViewMenu />);
      const row = within(openMenu()).getByRole("button", { name: "Settings" });
      expect(row.textContent).toBe("Settings");
      expect(screen.queryByRole("link", { name: /Settings/ })).toBeNull();
      fireEvent.click(row);
      expect(openSettings).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog", { name: "View options" })).toBeNull();
    } finally {
      undo();
    }
  });
});
