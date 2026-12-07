// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { moveTunableForce, PresetTuningPopover } from "./PresetTuningPopover";

import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { usePresetTuningStore } from "@/features/scene/graph/simulation/state/presetTuningStore";
import { useDevModeStore } from "@/shared/config/devMode";
import { useSimulationConfigStore } from "@/shared/store";

const initialSimulation = useSimulationStore.getState();
const initialConfig = useSimulationConfigStore.getState();

const chargeStrength = () =>
  (useSimulationConfigStore.getState().forceSpecs.find((spec) => spec.id === "charge")?.params as { strength: number })
    .strength;

describe("PresetTuningPopover, the bottom strip's tuning", () => {
  beforeEach(() => {
    // Radix sliders measure themselves; jsdom has no ResizeObserver.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    useSimulationStore.setState({ nodeLookup: new Map() });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    usePresetTuningStore.setState({ strengths: {} });
    useSimulationStore.setState(initialSimulation, true);
    useSimulationConfigStore.setState(initialConfig, true);
    useDevModeStore.setState({ devMode: false });
  });

  const renderFor = (presetId: string, onOpenChange = vi.fn()) => {
    useSimulationStore.getState().applyPreset(presetId);
    render(
      <PresetTuningPopover presetId={presetId} open onOpenChange={onOpenChange}>
        <button type="button">{presetId}</button>
      </PresetTuningPopover>,
    );
    return onOpenChange;
  };

  it("names the preset and offers one slider per tunable force that is on", () => {
    renderFor("force");
    expect(screen.getByRole("dialog", { name: "Tune Force" })).toBeTruthy();
    for (const name of ["Push apart", "Links pull", "Keep apart"]) {
      expect(screen.getByRole("slider", { name })).toBeTruthy();
    }
  });

  it("moves the force and keeps the strength for the browser", () => {
    renderFor("force");
    const before = chargeStrength();
    fireEvent.keyDown(screen.getByRole("slider", { name: "Push apart" }), { key: "ArrowRight" });
    expect(chargeStrength()).not.toBe(before);
    expect(usePresetTuningStore.getState().strengths.force.charge).toEqual({
      param: "strength",
      value: chargeStrength(),
    });
  });

  it("pushes harder moving right: ArrowRight on Push apart makes the charge more negative", () => {
    renderFor("force");
    const before = chargeStrength();
    fireEvent.keyDown(screen.getByRole("slider", { name: "Push apart" }), { key: "ArrowRight" });
    expect(chargeStrength()).toBeLessThan(before);
  });

  it("does not show for a preset other than the active one", () => {
    useSimulationStore.getState().applyPreset("force");
    render(
      <PresetTuningPopover presetId="tree" open onOpenChange={vi.fn()}>
        <button type="button">tree</button>
      </PresetTuningPopover>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("moves nothing for a preset that is not the active one (a closing popover is still mounted)", () => {
    useSimulationStore.getState().applyPreset("force");
    const before = useSimulationConfigStore.getState().forceSpecs;

    const moved = moveTunableForce("tree", { label: "Hold the tree", forceIds: ["x", "y", "z"] }, "strength", 0.9);

    expect(moved).toBe(false);
    expect(useSimulationConfigStore.getState().forceSpecs).toBe(before);
    expect(usePresetTuningStore.getState().strengths.tree).toBeUndefined();
  });

  it("moves the active preset's forces", () => {
    useSimulationStore.getState().applyPreset("force");
    expect(moveTunableForce("force", { label: "Push apart", forceIds: ["charge"] }, "strength", -300)).toBe(true);
    expect(chargeStrength()).toBe(-300);
  });

  it("moves every force a slider names together", () => {
    useSimulationConfigStore.setState({ dimensionality: 3 });
    renderFor("tree");
    fireEvent.keyDown(screen.getByRole("slider", { name: "Hold the tree" }), { key: "ArrowRight" });
    const kept = usePresetTuningStore.getState().strengths.tree;
    expect(Object.keys(kept).sort()).toEqual(["x", "y", "z"]);
  });

  it("in 2D keeps Tree's Hold the tree slider, since x and y are on", () => {
    useSimulationConfigStore.setState({ dimensionality: 2 });
    renderFor("tree");
    const z = useSimulationConfigStore.getState().forceSpecs.find((spec) => spec.id === "z");
    expect(z?.enabled).toBe(false);
    expect(screen.getByRole("slider", { name: "Hold the tree" })).toBeTruthy();
  });

  it("shows no slider for a preset whose forces are all off", () => {
    renderFor("draft");
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("moves the gravity field through strength01", () => {
    useSimulationStore.getState().applyPreset("draft");
    useSimulationConfigStore.getState().toggleForceSpec("gravitySinks");
    render(
      <PresetTuningPopover presetId="draft" open onOpenChange={vi.fn()}>
        <button type="button">draft</button>
      </PresetTuningPopover>,
    );
    fireEvent.keyDown(screen.getByRole("slider", { name: "Gravity field" }), { key: "ArrowRight" });
    expect(usePresetTuningStore.getState().strengths.draft.gravitySinks.param).toBe("strength01");
  });

  it("closes on Escape", () => {
    const onOpenChange = renderFor("force");
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Tune Force" }), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("puts the shipped strength back on Reset to how it ships", () => {
    renderFor("force");
    fireEvent.keyDown(screen.getByRole("slider", { name: "Push apart" }), { key: "ArrowRight" });
    expect(chargeStrength()).not.toBe(-40);
    fireEvent.click(screen.getByRole("button", { name: "Reset to how it ships" }));
    expect(chargeStrength()).toBe(-40);
    expect(usePresetTuningStore.getState().strengths.force).toBeUndefined();
  });

  // Physics is everyone's Panel (spec R28, final review F6); only the raw force editor is dev-only.
  it("offers the Physics Panel with Developer tools off, and the raw force editor only with them on", () => {
    renderFor("force");
    expect(screen.getByRole("button", { name: "Open the Physics Panel" })).toBeTruthy();
    expect(screen.queryByPlaceholderText("Preset Name (Press Enter to save)")).toBeNull();
    cleanup();
    useDevModeStore.setState({ devMode: true });
    renderFor("force");
    expect(screen.getByRole("button", { name: "Open the Physics Panel" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Preset Name (Press Enter to save)")).toBeTruthy();
  });
});
