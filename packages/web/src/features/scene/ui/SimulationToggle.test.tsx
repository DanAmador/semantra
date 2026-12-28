// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { SimulationToggle, simulationToggleColor } from "./SimulationToggle";

import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

afterEach(() => {
  cleanup();
  useThemeStore.getState().setPreference("system");
});

describe("SimulationToggle icon/state coherence (audit H4)", () => {
  it("shows the Pause action icon when the simulation is enabled", () => {
    useSimulationStore.setState({ enabled: true, simulationLayout: null });
    const { container } = render(<SimulationToggle />);
    const button = container.querySelector('[aria-label="Pause simulation"]');
    expect(button).not.toBeNull();
    // Icon must show the ACTION the aria-label names, a pause glyph.
    expect(button!.querySelector(".lucide-pause")).not.toBeNull();
    expect(button!.querySelector(".lucide-play")).toBeNull();
  });

  it("shows the Play action icon when the simulation is disabled", () => {
    useSimulationStore.setState({ enabled: false, simulationLayout: null });
    const { container } = render(<SimulationToggle />);
    const button = container.querySelector('[aria-label="Resume simulation"]');
    expect(button).not.toBeNull();
    expect(button!.querySelector(".lucide-play")).not.toBeNull();
    expect(button!.querySelector(".lucide-pause")).toBeNull();
  });
});

describe("SimulationToggle on paper (#128)", () => {
  it("is a quiet paper wash when settled or paused and the signal when the layout is hot", () => {
    expect(simulationToggleColor(true, 0)).toBe("rgb(235, 232, 224)");
    expect(simulationToggleColor(false, 0.8)).toBe("rgb(235, 232, 224)");
    expect(simulationToggleColor(true, 1)).toBe("rgb(224, 72, 42)");
    // Worker alpha can overshoot; the colour stays on the ramp.
    expect(simulationToggleColor(true, 3)).toBe("rgb(224, 72, 42)");
  });

  it("draws the settled wash behind the ink icon", () => {
    useSimulationStore.setState({ enabled: true, simulationLayout: null });
    const { container } = render(<SimulationToggle />);
    const button = container.querySelector<HTMLElement>('[aria-label="Pause simulation"]');
    expect(button!.style.backgroundColor).toBe("rgb(235, 232, 224)");
  });
});

describe("SimulationToggle in dark mode (#131)", () => {
  it("is a quiet ink step when settled or paused and the lifted signal when hot", () => {
    expect(simulationToggleColor(true, 0, "dark")).toBe("rgb(52, 50, 43)");
    expect(simulationToggleColor(false, 0.8, "dark")).toBe("rgb(52, 50, 43)");
    expect(simulationToggleColor(true, 1, "dark")).toBe("rgb(235, 90, 60)");
    expect(simulationToggleColor(true, 3, "dark")).toBe("rgb(235, 90, 60)");
    // Light is unchanged when no theme is given.
    expect(simulationToggleColor(true, 0)).toBe(simulationToggleColor(true, 0, "light"));
  });

  it("draws the dark wash when the page is dark", () => {
    useThemeStore.getState().setPreference("dark");
    useSimulationStore.setState({ enabled: true, simulationLayout: null });
    const { container } = render(<SimulationToggle />);
    const button = container.querySelector<HTMLElement>('[aria-label="Pause simulation"]');
    expect(button!.style.backgroundColor).toBe("rgb(52, 50, 43)");
  });
});
