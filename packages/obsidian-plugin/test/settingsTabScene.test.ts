// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  SCENE_SETTINGS,
  SCENE_SETTINGS_STORAGE_KEY,
  loadSceneSettings,
  type SceneSetting,
} from "../../web/src/features/settings/sceneSettings";

// A fake of the few Obsidian classes the tab draws with: each Setting records its name and controls.
const rows: { name: string; kind?: "toggle" | "slider"; toggle?: (v: boolean) => void; slider?: (v: number) => void }[] = [];
vi.mock("obsidian", () => {
  class Setting {
    row: (typeof rows)[number] = { name: "" };
    constructor() {
      rows.push(this.row);
    }
    setName(name: string) {
      this.row.name = name;
      return this;
    }
    setDesc() {
      return this;
    }
    setHeading() {
      return this;
    }
    addToggle(build: (t: unknown) => void) {
      const control = { setValue: () => control, onChange: (f: (v: boolean) => void) => ((this.row.toggle = f), control) };
      this.row.kind = "toggle";
      build(control);
      return this;
    }
    addSlider(build: (s: unknown) => void) {
      const control = { setLimits: () => control, setValue: () => control, setDynamicTooltip: () => control, onChange: (f: (v: number) => void) => ((this.row.slider = f), control) };
      this.row.kind = "slider";
      build(control);
      return this;
    }
    addDropdown(build: (d: unknown) => void) {
      const control = { addOptions: () => control, setValue: () => control, onChange: () => control };
      build(control);
      return this;
    }
    addText(build: (t: unknown) => void) {
      const control = { setValue: () => control, onChange: () => control };
      build(control);
      return this;
    }
  }
  class PluginSettingTab {
    containerEl = { empty: () => rows.splice(0) };
    constructor(public app: unknown, public plugin: unknown) {}
  }
  return { Setting, PluginSettingTab };
});

const { DEFAULT_SETTINGS } = await import("../src/host/settings");
const { SemantraSettingTab } = await import("../src/host/settingsTab");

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

const draw = (list?: readonly SceneSetting[]) => {
  const tab = new SemantraSettingTab({} as never, {} as never, { ...DEFAULT_SETTINGS }, async () => undefined, storage, undefined, list);
  tab.display();
  return rows.map((r) => r.name);
};

beforeEach(() => {
  rows.splice(0);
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
    rows.find((r) => r.name === "3D")?.toggle?.(false);
    const stored = JSON.parse(storage.get(SCENE_SETTINGS_STORAGE_KEY) ?? "{}");
    expect(stored.threeD).toBe(false);
    expect(loadSceneSettings(storage).threeD).toBe(false);
  });

  it("shows Field of view once Depth is on, and keeps the other values when one changes", () => {
    draw();
    rows.find((r) => r.name === "Depth")?.toggle?.(true);
    expect(rows.map((r) => r.name)).toContain("Field of view");
    rows.find((r) => r.name === "Field of view")?.slider?.(60);
    expect(loadSceneSettings(storage)).toMatchObject({ threeD: true, depth: true, fieldOfView: 60 });
  });

  it("shows a setting added to the list, and not one the list keeps out of the plugin", () => {
    const added: SceneSetting = { key: "haze", kind: "switch", label: "Haze", description: "", default: false, inPlugin: true };
    const hidden: SceneSetting = { key: "pace", kind: "switch", label: "Pace", description: "", default: false, inPlugin: false };
    const names = draw([...SCENE_SETTINGS, added, hidden]);
    expect(names).toContain("Haze");
    expect(names).not.toContain("Pace");
  });
});
