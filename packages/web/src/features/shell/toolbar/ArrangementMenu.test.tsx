// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

import { ArrangementMenu } from "./ArrangementMenu";

import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { useDevModeStore } from "@/shared/config/devMode";

const initialSheet = usePhoneSheetStore.getState();

/** The corner owns the open state (one popover at a time); this stands in for it. */
const Corner = () => {
  const [open, setOpen] = useState(false);
  return <ArrangementMenu open={open} onOpenChange={setOpen} />;
};

const stubPhone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === PHONE_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const openCorner = (name = "Arrangement and Panels") => {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog", { name: "Arrangement and Panels" });
};

describe("The corner's Arrangement and Panels button (ui-audit/228)", () => {
  beforeEach(() => {
    useDevModeStore.setState({ devMode: false });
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
    usePhoneSheetStore.setState(initialSheet, true);
  });

  it("opens the Arrangement before the Panels, each Arrangement with its one word", () => {
    render(<Corner />);
    const menu = openCorner();
    const arrangement = within(menu).getByRole("radiogroup", { name: "Arrangement" });
    const panels = within(menu).getByRole("list", { name: "Panels" });
    expect(Boolean(arrangement.compareDocumentPosition(panels) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(within(arrangement).getAllByRole("radio").map((radio) => radio.textContent)).toEqual([
      "ExploreScene",
      "QueryQueries",
      "InspectInspector",
      "ThinFolded",
    ]);
    expect(within(menu).getByRole("button", { name: "Reset this arrangement" })).toBeTruthy();
  });

  it("offers the six Panels everyone sees, and the two Developer tools adds only with it (R28, ticket 072)", () => {
    render(<Corner />);
    let menu = openCorner();
    for (const name of ["Inspector", "Timeline", "Datasets", "Connector library", "Physics", "Scene Queries"]) {
      expect(within(menu).getByRole("checkbox", { name })).toBeTruthy();
    }
    for (const name of ["Graph Changes", "Seed"]) {
      expect(within(menu).queryByRole("checkbox", { name })).toBeNull();
    }
    cleanup();

    useDevModeStore.setState({ devMode: true });
    render(<Corner />);
    menu = openCorner();
    for (const name of ["Graph Changes", "Seed"]) {
      expect(within(menu).getByRole("checkbox", { name })).toBeTruthy();
    }
  });

  it("opens a panel from its row and ticks it, and stays open on a desktop", () => {
    // The Inspector row needs something to inspect (#86).
    useSelectionStore.getState().applyNodes(new Set(["ada"]), "replace");
    // The phone sheet is the seam's route that needs no dockview: its tabs are the open Panels.
    usePhoneSheetStore.getState().setMounted(true);
    try {
      render(<Corner />);
      const menu = openCorner();
      fireEvent.click(within(menu).getByRole("checkbox", { name: "Inspector" }));
      expect(usePhoneSheetStore.getState().tabs).toContain("node-details");
      expect(within(menu).getByRole("checkbox", { name: "Inspector" }).getAttribute("aria-checked")).toBe("true");
      expect(screen.getByRole("dialog", { name: "Arrangement and Panels" })).toBeTruthy();
    } finally {
      useSelectionStore.getState().clear("all");
    }
  });

  // Layouts do not apply on a phone (spec §10): Panels only, and the popover gets out of the sheet's way (scene-ux R23).
  it("on a phone, shows Panels only and closes when a Panel is picked", () => {
    stubPhone();
    usePhoneSheetStore.setState({ mounted: true, shown: false, tabs: [], active: null });
    render(<Corner />);
    const menu = openCorner("Panels");
    expect(within(menu).queryByRole("radiogroup", { name: "Arrangement" })).toBeNull();
    expect(within(menu).queryByRole("button", { name: "Reset this arrangement" })).toBeNull();
    fireEvent.click(within(menu).getByRole("checkbox", { name: "Physics" }));
    expect(screen.queryByRole("dialog", { name: "Arrangement and Panels" })).toBeNull();
    expect(usePhoneSheetStore.getState().tabs).toContain("physics");
  });
});
