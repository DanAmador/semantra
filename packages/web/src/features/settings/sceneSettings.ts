// packages/web/src/features/settings/sceneSettings.ts
/**
 * The Scene's look settings as one list, read by the Settings page and by the Obsidian plugin's
 * settings tab (which imports this file by relative path, so it holds data and pure functions only:
 * no React, no app imports). A feature adds a setting by adding one entry to `SCENE_SETTINGS`; both
 * places draw it, keep it, and read it back safely.
 */
import type { HostStorage } from "../../shared/host/hostPort";

interface SceneSettingBase {
  /** The saved name. Never reuse one for a different meaning. */
  key: string;
  label: string;
  description: string;
  /** Whether the Obsidian plugin's tab shows it (Motion's settings are set where Motion starts, so they stay out). */
  inPlugin: boolean;
}

export interface SwitchSetting extends SceneSettingBase {
  kind: "switch";
  default: boolean;
}

export interface SliderSetting extends SceneSettingBase {
  kind: "slider";
  default: number;
  min: number;
  max: number;
  step: number;
  /** The value as a person reads it, such as "35°". */
  format: (value: number) => string;
  /** Shown only while this switch setting is on. */
  whileOn?: string;
}

export type SceneSetting = SwitchSetting | SliderSetting;
export type SceneSettingValue = boolean | number;
export type SceneSettingValues = Record<string, SceneSettingValue>;

export const SCENE_SETTINGS: readonly SceneSetting[] = [
  {
    key: "threeD",
    kind: "switch",
    label: "3D",
    description: "On lays the graph out in space, off flattens it onto a plane.",
    default: true,
    inPlugin: true,
  },
  {
    key: "depth",
    kind: "switch",
    label: "Depth",
    description: "On: far nodes look smaller. Off: every node keeps its size.",
    default: false,
    inPlugin: true,
  },
  {
    key: "fieldOfView",
    kind: "slider",
    label: "Field of view",
    description: "How wide the camera sees while Depth is on.",
    default: 35,
    min: 10,
    max: 90,
    step: 1,
    format: (value) => `${Math.round(value)}°`,
    whileOn: "depth",
    inPlugin: true,
  },
];

/** One saved value, or the default when it is missing or of the wrong kind. */
export const readSceneSetting = (setting: SceneSetting, raw: unknown): SceneSettingValue => {
  if (setting.kind === "switch") return typeof raw === "boolean" ? raw : setting.default;
  return typeof raw === "number" && Number.isFinite(raw) ? Math.min(setting.max, Math.max(setting.min, raw)) : setting.default;
};

/** Saved values as an object (anything unreadable is the defaults). Keys the list does not know are dropped. */
export const readSceneSettings = (raw: unknown, list: readonly SceneSetting[] = SCENE_SETTINGS): SceneSettingValues => {
  const object = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(list.map((setting) => [setting.key, readSceneSetting(setting, object[setting.key])]));
};

/** The settings a surface shows. */
export const sceneSettingsFor = (surface: "page" | "plugin", list: readonly SceneSetting[] = SCENE_SETTINGS): SceneSetting[] =>
  surface === "plugin" ? list.filter((setting) => setting.inPlugin) : [...list];

/** The key, shared by the app and (inside Obsidian) the plugin tab: both keep it in the host's storage. */
export const SCENE_SETTINGS_STORAGE_KEY = "semantra.scene-settings";

type ReadStorage = Pick<HostStorage, "get">;
type WriteStorage = Pick<HostStorage, "set">;

export const loadSceneSettings = (storage: ReadStorage | null, list: readonly SceneSetting[] = SCENE_SETTINGS): SceneSettingValues => {
  try {
    const text = storage?.get(SCENE_SETTINGS_STORAGE_KEY);
    return readSceneSettings(text ? JSON.parse(text) : null, list);
  } catch {
    return readSceneSettings(null, list);
  }
};

export const saveSceneSettings = (storage: WriteStorage | null, values: SceneSettingValues): void => {
  try {
    storage?.set(SCENE_SETTINGS_STORAGE_KEY, JSON.stringify(values));
  } catch {
    // Storage full or blocked: the choice still holds for this visit.
  }
};
