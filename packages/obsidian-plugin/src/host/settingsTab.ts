// packages/obsidian-plugin/src/host/settingsTab.ts
import { PluginSettingTab, type App, type Plugin, type SettingDefinition, type SettingDefinitionItem } from "obsidian";

import {
  loadSceneSettings,
  sceneSettingsFor,
  saveSceneSettings,
  SCENE_SETTINGS,
  type SceneSetting,
  type SceneSettingValues,
} from "../../../web/src/features/settings/sceneSettings";
import type { HostStorage } from "../../../web/src/shared/host/hostPort";

import { DEFAULT_SETTINGS, keyList, type SemantraSettings } from "./settings";
import type { SimilarControls } from "./similarSetup";

/** Obsidian's settings window on the tab of the plugin `id`. `app.setting` is in every Obsidian but not in its types. */
export const openSettingTab = (app: App, id: string): void => {
  const { setting } = app as App & { setting?: { open(): void; openTabById(id: string): void } };
  setting?.open();
  setting?.openTabById(id);
};

export class SemantraSettingTab extends PluginSettingTab {
  private similarStatus?: Awaited<ReturnType<SimilarControls["status"]>>;
  private statusRequest = 0;

  constructor(
    app: App,
    plugin: Plugin,
    private readonly settings: SemantraSettings,
    private readonly save: (next: Partial<SemantraSettings>) => Promise<void>,
    /** The host's storage, where the Scene reads its look settings at start. */
    private readonly storage: HostStorage,
    /** Similar's downloads, in the public edition only (ticket 037). */
    private readonly similar?: SimilarControls,
    /** The Scene's look settings (the list the Settings page also draws); tests pass their own. */
    private readonly sceneSettings: readonly SceneSetting[] = SCENE_SETTINGS,
  ) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const items: SettingDefinitionItem[] = [
      {
        name: "Follow the open note",
        desc: "Highlights the open note and moves to it. When the graph shows one note and its links, it switches to the note you open.",
        render: (row) => { row.addToggle((toggle) => toggle.setValue(this.settings.followActiveNote).onChange((value) => this.save({ followActiveNote: value }))); },
      },
      {
        name: "Open Semantra when Obsidian starts",
        render: (row) => { row.addToggle((toggle) => toggle.setValue(this.settings.openOnStartup).onChange((value) => this.save({ openOnStartup: value }))); },
      },
      {
        name: "Links to follow from the open note",
        desc: "1 shows the notes it links to. 2 also shows what those link to.",
        render: (row) => {
          row.addDropdown((dropdown) => dropdown.addOptions({ "1": "1", "2": "2" }).setValue(String(this.settings.localViewDepth))
            .onChange((value) => this.save({ localViewDepth: value === "2" ? 2 : 1 })));
        },
      },
      {
        name: "Up properties",
        desc: "Properties whose links point up to a parent note, such as up. Separate names with commas.",
        render: (row) => { row.addText((text) => text.setValue(this.settings.upKeys.join(", ")).onChange((value) => this.save({ upKeys: keyList(value, DEFAULT_SETTINGS.upKeys) }))); },
      },
      {
        name: "Related properties",
        desc: "Properties whose links point to related notes, such as related. Separate names with commas.",
        render: (row) => { row.addText((text) => text.setValue(this.settings.relatedKeys.join(", ")).onChange((value) => this.save({ relatedKeys: keyList(value, DEFAULT_SETTINGS.relatedKeys) }))); },
      },
    ];
    const scene = sceneSettingsFor("plugin", this.sceneSettings);
    if (scene.length) items.push({ type: "group", heading: "Scene", items: scene.map((setting) => this.sceneDefinition(setting)) });
    if (this.similar) {
      void this.refreshSimilar(this.similar);
      items.push(...this.similarDefinitions(this.similar));
    }
    return items;
  }

  /** The Scene and this tab read and write the same vault-local settings. */
  private sceneDefinition(setting: SceneSetting): SettingDefinition {
    const values = () => loadSceneSettings(this.storage, this.sceneSettings);
    const change = (value: boolean | number) => {
      const next: SceneSettingValues = { ...values(), [setting.key]: value };
      saveSceneSettings(this.storage, next);
      if (this.sceneSettings.some((other) => other.kind === "slider" && other.whileOn === setting.key)) this.update();
    };
    const gate = setting.kind === "slider" ? setting.whileOn : undefined;
    return {
      name: setting.label,
      desc: setting.description,
      visible: () => gate === undefined || values()[gate] === true,
      render: (row) => {
        if (setting.kind === "switch") {
          row.addToggle((toggle) => toggle.setValue(values()[setting.key] === true).onChange(change));
        } else {
          row.addSlider((control) => control.setLimits(setting.min, setting.max, setting.step)
            .setValue(Number(values()[setting.key])).onChange(change));
        }
      },
    };
  }

  /** Status can change outside the tab. Refresh the indexed definitions only when it changes. */
  private async refreshSimilar(similar: SimilarControls): Promise<void> {
    const request = ++this.statusRequest;
    const status = await similar.status();
    if (request !== this.statusRequest) return;
    const previous = this.similarStatus;
    if (previous?.mode === status.mode && previous.kept === status.kept && previous.megabytes === status.megabytes) return;
    this.similarStatus = status;
    this.update();
  }

  private similarDefinitions(similar: SimilarControls): SettingDefinition[] {
    const status = this.similarStatus;
    const explain = `Find notes by meaning. It downloads a runtime${status ? ` (about ${status.megabytes} MB)` : ""} and a language model (about 135 MB) once, and runs on this computer. Your notes are never uploaded for it.`;
    const state = !status ? "Checking download status…"
      : status.mode === "on" && status.kept ? "Similar is on."
      : status.mode === "on" ? "Similar is on, and will download when it is next needed."
      : status.mode === "off" ? "Similar is off."
      : "Semantra will ask the first time Similar is needed.";
    return [
      { name: "Similar", desc: `${explain} ${state}`, render: (row) => { row.setHeading(); } },
      {
        name: "Turn on Similar",
        visible: () => !!status && status.mode !== "on",
        render: (row) => {
          row.addButton((button) => button.setButtonText("Turn on and download").setCta().onClick(async () => {
            button.setDisabled(true);
            await similar.turnOn();
            await this.refreshSimilar(similar);
          }));
        },
      },
      {
        name: "Turn off Similar",
        desc: "Keeps what was downloaded.",
        visible: () => status?.mode === "on",
        render: (row) => {
          row.addButton((button) => button.setButtonText("Turn off").onClick(async () => {
            similar.turnOff();
            await this.refreshSimilar(similar);
          }));
        },
      },
      {
        name: "Remove the downloads",
        desc: "Frees the runtime and the language model. Similar asks again the next time it is needed.",
        visible: () => status?.kept === true,
        render: (row) => {
          row.addButton((button) => button.setButtonText("Remove").setDestructive().onClick(async () => {
            button.setDisabled(true);
            await similar.remove();
            await this.refreshSimilar(similar);
          }));
        },
      },
    ];
  }
}
