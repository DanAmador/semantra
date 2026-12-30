// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readSceneSettings, SCENE_SETTINGS, SCENE_SETTINGS_STORAGE_KEY, type SceneSetting } from "./sceneSettings";
import { startSceneSettings, useSceneSettingsStore } from "./sceneSettingsStore";
import { SettingsPage } from "./SettingsPage";
import { SceneSettingsSection, SETTINGS_SECTIONS } from "./settingsSections";

import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

// Radix's slider measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const reset = () => {
  localStorage.clear();
  useSceneSettingsStore.setState({ values: readSceneSettings(null) });
  useSimulationConfigStore.getState().setDimensionality(3);
  useSimulationConfigStore.getState().setCameraProjection("orthographic");
  useSimulationConfigStore.getState().setPerspectiveFov(35);
};
beforeEach(reset);
afterEach(() => {
  cleanup();
  reset();
});

const saved = () => JSON.parse(localStorage.getItem(SCENE_SETTINGS_STORAGE_KEY) ?? "{}");

describe("scene settings are remembered", () => {
  it("reads only well-formed values and falls back to the defaults", () => {
    expect(readSceneSettings(null)).toEqual({ threeD: true, depth: false, fieldOfView: 35 });
    expect(readSceneSettings({ threeD: "no", depth: true, fieldOfView: 500 })).toEqual({ threeD: true, depth: true, fieldOfView: 90 });
  });

  it("3D off, Depth on and a field of view survive a reload, applied at start", () => {
    const stop = startSceneSettings();
    act(() => {
      useSimulationConfigStore.getState().setDimensionality(2); // what the View menu's switch does
      useSimulationConfigStore.getState().setCameraProjection("perspective");
      useSimulationConfigStore.getState().setPerspectiveFov(50);
    });
    expect(saved()).toEqual({ threeD: false, depth: true, fieldOfView: 50 });
    stop();

    // A reload: the Scene's own defaults come back, then start brings the saved values in.
    useSimulationConfigStore.getState().setDimensionality(3);
    useSimulationConfigStore.getState().setCameraProjection("orthographic");
    useSimulationConfigStore.getState().setPerspectiveFov(35);
    const epoch = useSimulationConfigStore.getState().dimensionalityEpoch;
    const stop2 = startSceneSettings();
    const scene = useSimulationConfigStore.getState();
    expect([scene.dimensionality, scene.cameraProjection, scene.perspectiveFov]).toEqual([2, "perspective", 50]);
    expect(scene.dimensionalityEpoch).toBe(epoch + 1); // one change, so one layout
    stop2();
  });

  it("a change made on the Settings page is saved and put into the Scene", () => {
    render(<SceneSettingsSection />);
    act(() => useSceneSettingsStore.getState().set("threeD", false));
    expect(saved().threeD).toBe(false);
    expect(useSimulationConfigStore.getState().dimensionality).toBe(2);
  });
});

describe("the Settings page reads the shared list", () => {
  const page = (settings: readonly SceneSetting[]) =>
    render(
      <MemoryRouter>
        <SettingsPage
          abilities={{ embedded: false, hostTheme: false, accounts: false }}
          sections={SETTINGS_SECTIONS.map((s) => (s.id === "scene" ? { ...s, component: () => <SceneSettingsSection settings={settings} /> } : s))}
        />
      </MemoryRouter>,
    );

  it("shows 3D and Depth, and Field of view only while Depth is on", () => {
    page(SCENE_SETTINGS);
    expect(screen.getByRole("switch", { name: "3D" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Depth" })).toBeTruthy();
    expect(screen.queryByText("Field of view")).toBeNull();
    act(() => useSceneSettingsStore.getState().set("depth", true));
    expect(screen.getByText("Field of view")).toBeTruthy();
  });

  it("shows a setting added to the list", () => {
    page([...SCENE_SETTINGS, { key: "haze", kind: "switch", label: "Haze", description: "", default: false, inPlugin: true }]);
    expect(screen.getByRole("switch", { name: "Haze" })).toBeTruthy();
  });
});
