// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({ chooseLayout: vi.fn(), resetActiveLayout: vi.fn() }));
vi.mock("@/features/scene/dock/namedLayouts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/scene/dock/namedLayouts")>()),
  chooseLayout: actions.chooseLayout,
  resetActiveLayout: actions.resetActiveLayout,
}));

import { LayoutSection } from "./LayoutSection";

import { useLayoutStore } from "@/features/scene/dock/layoutStore";

describe("LayoutSection", () => {
  beforeEach(() => useLayoutStore.setState({ active: null, current: null, kept: {} }));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("offers Explore, Query, Inspect and Thin as one choice, Explore checked when nothing is on screen", () => {
    render(<LayoutSection />);
    const group = screen.getByRole("radiogroup", { name: "Arrangement" });
    const radios = screen.getAllByRole("radio");
    expect(group).toBeTruthy();
    expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual(["Explore", "Query", "Inspect", "Thin"]);
    // What each promises, one word each, under its name (ui-audit/228).
    expect(radios.map((radio) => radio.textContent)).toEqual(["ExploreScene", "QueryQueries", "InspectInspector", "ThinFolded"]);
    expect(screen.getByRole("radio", { name: "Explore" }).getAttribute("aria-checked")).toBe("true");
  });

  it("checks the Layout on screen, a started one included", () => {
    useLayoutStore.setState({ current: "thin" });
    render(<LayoutSection />);
    expect(screen.getByRole("radio", { name: "Thin" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Explore" }).getAttribute("aria-checked")).toBe("false");
  });

  it("picking a Layout chooses it", () => {
    render(<LayoutSection />);
    fireEvent.click(screen.getByRole("radio", { name: "Query" }));
    expect(actions.chooseLayout).toHaveBeenCalledWith("query");
  });

  it("Reset this arrangement puts the Layout on screen back to how it ships", () => {
    render(<LayoutSection />);
    fireEvent.click(screen.getByRole("button", { name: "Reset this arrangement" }));
    expect(actions.resetActiveLayout).toHaveBeenCalledTimes(1);
  });
});
