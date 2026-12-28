// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  SCENE_SETTINGS,
  SCENE_SETTINGS_STORAGE_KEY,
  loadSceneSettings,
  type SceneSetting,
} from "../../web/src/features/settings/sceneSettings";

import { settingsIn, type FakeEl } from "./obsidianStub";
import { DEFAULT_SETTINGS } from "../src/host/settings";
import { SemantraSettingTab } from "../src/host/settingsTab";

const memory = () => {
  const map = new Map<string, string>();
  return {
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => void map.set(k, v),
    remove: (k: string) => void map.delete(k),
    keys: () => [...map.keys()],
  };
};
let storage = memory();

let tab: SemantraSettingTab;
const rows = () => settingsIn((tab as unknown as { containerEl: FakeEl }).containerEl);
const draw = (list?: readonly SceneSetting[]) => {
  tab = new SemantraSettingTab({} as never, {} as never, { ...DEFAULT_SETTINGS }, async () => undefined, storage, undefined, list);
  tab.update();
  return rows().map((r) => r.name);
};

beforeEach(() => {
  storage = memory();
});

describe("the plugin tab's Scene settings", () => {
  it("draws the shared list: 3D and Depth, and Field of view only while Depth is on", () => {
    const names = draw();
    expect(names).toEqual(expect.arrayContaining(["3D", "Depth"]));
    expect(names).not.toContain("Field of view");
    expect(names).not.toContain("Motion");
  });

  it("keeps 3D off for the next start, where the Scene reads it", () => {
    draw();
    rows().find((r) => r.name === "3D")?.controls[0]?.change(false);
    const stored = JSON.parse(storage.get(SCENE_SETTINGS_STORAGE_KEY) ?? "{}");
    expect(stored.threeD).toBe(false);
    expect(loadSceneSettings(storage).threeD).toBe(false);
  });

  it("shows Field of view once Depth is on, and keeps the other values when one changes", () => {
    draw();
    rows().find((r) => r.name === "Depth")?.controls[0]?.change(true);
    expect(rows().map((r) => r.name)).toContain("Field of view");
    rows().find((r) => r.name === "Field of view")?.controls[0]?.change(60);
    expect(loadSceneSettings(storage)).toMatchObject({ threeD: true, depth: true, fieldOfView: 60 });
    rows().find((r) => r.name === "Depth")?.controls[0]?.change(false);
    expect(rows().map((r) => r.name)).not.toContain("Field of view");
    expect(loadSceneSettings(storage).fieldOfView).toBe(60);
  });

  it("shows a setting added to the list, and not one the list keeps out of the plugin", () => {
    const added: SceneSetting = { key: "haze", kind: "switch", label: "Haze", description: "", default: false, inPlugin: true };
    const hidden: SceneSetting = { key: "pace", kind: "switch", label: "Pace", description: "", default: false, inPlugin: false };
    const names = draw([...SCENE_SETTINGS, added, hidden]);
    expect(names).toContain("Haze");
    expect(names).not.toContain("Pace");
  });
});
