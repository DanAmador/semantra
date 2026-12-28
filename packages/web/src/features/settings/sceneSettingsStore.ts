import { create } from "zustand";

import {
  loadSceneSettings,
  saveSceneSettings,
  SCENE_SETTINGS,
  type SceneSettingValue,
  type SceneSettingValues,
} from "./sceneSettings";

import { onStorageMoved, savedState } from "@/shared/host/hostStorage";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

const storage = { get: savedState.getItem, set: savedState.setItem };

/** Where a setting lives in the Scene: how to apply a saved value, and how to read the Scene's current one. */
interface Bridge {
  apply: (value: SceneSettingValue) => void;
  read: () => SceneSettingValue;
}

const scene = () => useSimulationConfigStore.getState();

/** A setting with no bridge is only kept (and shown); a feature that adds one to the list adds its bridge here. */
const BRIDGES: Record<string, Bridge> = {
  threeD: { apply: (on) => scene().setDimensionality(on ? 3 : 2), read: () => scene().dimensionality === 3 },
  depth: { apply: (on) => scene().setCameraProjection(on ? "perspective" : "orthographic"), read: () => scene().cameraProjection === "perspective" },
  fieldOfView: { apply: (fov) => scene().setPerspectiveFov(Number(fov)), read: () => scene().perspectiveFov },
};

interface SceneSettingsState {
  values: SceneSettingValues;
  set: (key: string, value: SceneSettingValue) => void;
}

/** The saved values. `set` keeps them and puts them in the Scene. */
export const useSceneSettingsStore = create<SceneSettingsState>((set, get) => ({
  values: loadSceneSettings(storage),
  set: (key, value) => {
    const values = { ...loadSceneSettings(storage), ...get().values, [key]: value };
    set({ values });
    saveSceneSettings(storage, values);
    BRIDGES[key]?.apply(value);
  },
}));
onStorageMoved({ read: () => useSceneSettingsStore.setState({ values: loadSceneSettings(storage) }) });

/** What the Scene has now, for the keys that have a bridge. */
const sceneValues = (): SceneSettingValues =>
  Object.fromEntries(SCENE_SETTINGS.flatMap(({ key }) => (BRIDGES[key] ? [[key, BRIDGES[key].read()]] : [])));

/**
 * Call once at start, before the Scene first lays out: puts the saved values into the Scene through the
 * same store calls the switches use (so 3D off is one layout, not two), then keeps them saved whenever
 * the Scene's View menu, or the Obsidian tab, changes one. Returns the unsubscribe.
 */
export const startSceneSettings = (): (() => void) => {
  const saved = loadSceneSettings(storage);
  useSceneSettingsStore.setState({ values: saved });
  for (const { key } of SCENE_SETTINGS) {
    const value = saved[key];
    if (BRIDGES[key] && value !== undefined) BRIDGES[key].apply(value);
  }
  return useSimulationConfigStore.subscribe(() => {
    const now = sceneValues();
    const { values } = useSceneSettingsStore.getState();
    if (Object.keys(now).every((key) => now[key] === values[key])) return;
    const next = { ...loadSceneSettings(storage), ...values, ...now };
    useSceneSettingsStore.setState({ values: next });
    saveSceneSettings(storage, next);
  });
};
