// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PanelsSection } from "./PanelsSection";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { useDevModeStore } from "@/shared/config/devMode";

const resetSheet = () => usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });

describe("PanelsSection", () => {
  beforeEach(() => {
    useDevModeStore.setState({ devMode: false });
    resetSheet();
    useDatasetsDrawerStore.setState({ open: false, face: "scene" });
  });
  afterEach(() => {
    cleanup();
    useSelectionStore.getState().clear("all");
    useDevModeStore.setState({ devMode: false });
    resetSheet();
    useDatasetsDrawerStore.setState({ open: false, face: "scene" });
  });

  it("lists the six Panels everyone sees, Scene Queries among them, and Developer tools adds Graph Changes and Seed (R28, ticket 072)", () => {
    render(<PanelsSection />);
    for (const name of ["Inspector", "Timeline", "Datasets", "Connector library", "Physics", "Scene Queries"]) {
      expect(screen.getByRole("checkbox", { name })).toBeTruthy();
    }
    for (const name of ["Graph Changes", "Seed"]) {
      expect(screen.queryByRole("checkbox", { name })).toBeNull();
    }
    cleanup();

    useDevModeStore.setState({ devMode: true });
    render(<PanelsSection />);
    for (const name of ["Graph Changes", "Seed"]) {
      expect(screen.getByRole("checkbox", { name })).toBeTruthy();
    }
  });

  it("offers the Inspector row only when there is something to inspect", () => {
    render(<PanelsSection />);
    const row = () => screen.getByRole("checkbox", { name: "Inspector" }) as HTMLButtonElement;
    expect(row().disabled).toBe(true);
    expect(row().title).toBe("Select a node to inspect it");

    act(() => useSelectionStore.getState().applyNodes(new Set(["ada"]), "replace"));
    expect(row().disabled).toBe(false);
  });

  it("opens a Panel from its row and ticks it", () => {
    // The phone sheet is the seam's route that needs no dockview: its tabs are the open Panels.
    usePhoneSheetStore.getState().setMounted(true);
    render(<PanelsSection />);
    const row = () => screen.getByRole("checkbox", { name: "Physics" });
    expect(row().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(row());
    expect(usePhoneSheetStore.getState().tabs).toContain("physics");
    expect(row().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(row());
    expect(usePhoneSheetStore.getState().tabs).not.toContain("physics");
  });
});
