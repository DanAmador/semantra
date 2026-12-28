// packages/obsidian-plugin/src/host/settingsTab.ts
import { PluginSettingTab, Setting, type App, type Plugin } from "obsidian";

import {
  loadSceneSettings,
  sceneSettingsFor,
  saveSceneSettings,
  SCENE_SETTINGS,
  type SceneSetting,
  type SceneSettingValues,
  type SliderSetting,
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
  /** Each `display` bumps it, so a Similar section still waiting on its status does not land in a newer display. */
  private renders = 0;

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

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    this.renders += 1;
    new Setting(containerEl)
      .setName("Follow the open note")
      .setDesc("Highlight the note open in the editor and move the camera to it.")
      .addToggle((toggle) => toggle.setValue(this.settings.followActiveNote).onChange((value) => this.save({ followActiveNote: value })));
    new Setting(containerEl)
      .setName("Open Semantra when Obsidian starts")
      .addToggle((toggle) => toggle.setValue(this.settings.openOnStartup).onChange((value) => this.save({ openOnStartup: value })));
    new Setting(containerEl)
      .setName("Show the open note: depth")
      .setDesc("How many links away the command reaches.")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ "1": "1", "2": "2" })
          .setValue(String(this.settings.localViewDepth))
          .onChange((value) => this.save({ localViewDepth: value === "2" ? 2 : 1 })),
      );
    new Setting(containerEl)
      .setName("Up properties")
      .setDesc("Properties whose links point up to a parent note, such as up. Separate names with commas.")
      .addText((text) => text.setValue(this.settings.upKeys.join(", ")).onChange((value) => this.save({ upKeys: keyList(value, DEFAULT_SETTINGS.upKeys) })));
    new Setting(containerEl)
      .setName("Related properties")
      .setDesc("Properties whose links point to related notes, such as related. Separate names with commas.")
      .addText((text) => text.setValue(this.settings.relatedKeys.join(", ")).onChange((value) => this.save({ relatedKeys: keyList(value, DEFAULT_SETTINGS.relatedKeys) })));
    this.showSceneSettings();
    if (this.similar) void this.showSimilar(this.similar, this.renders);
  }

  /**
   * The Scene's look settings, drawn from the shared list. They are kept in this vault's own storage,
   * the one the Scene reads, so a choice made here stays in this vault.
   */
  private showSceneSettings(): void {
    const { containerEl } = this;
    const list = sceneSettingsFor("plugin", this.sceneSettings);
    if (list.length === 0) return;
    const values = loadSceneSettings(this.storage, this.sceneSettings);
    const change = (setting: SceneSetting, value: boolean | number) => {
      const next: SceneSettingValues = { ...loadSceneSettings(this.storage, this.sceneSettings), [setting.key]: value };
      saveSceneSettings(this.storage, next);
      if (this.sceneSettings.some((other) => other.kind === "slider" && other.whileOn === setting.key)) this.display();
    };
    new Setting(containerEl).setName("Scene").setHeading();
    for (const setting of list) {
      const gate = setting.kind === "slider" ? setting.whileOn : undefined;
      if (gate !== undefined && values[gate] !== true) continue;
      const row = new Setting(containerEl).setName(setting.label).setDesc(setting.description);
      if (setting.kind === "switch") {
        row.addToggle((toggle) => toggle.setValue(values[setting.key] === true).onChange((value) => change(setting, value)));
      } else {
        const slider: SliderSetting = setting;
        row.addSlider((control) =>
          control
            .setLimits(slider.min, slider.max, slider.step)
            .setValue(Number(values[slider.key]))
            .setDynamicTooltip()
            .onChange((value) => change(slider, value)),
        );
      }
    }
  }

  /** Similar (ticket 037): what it is, what it downloads, and the way to turn it on, off or away. */
  private async showSimilar(similar: SimilarControls, render: number): Promise<void> {
    const { containerEl } = this;
    const { mode, kept, megabytes } = await similar.status();
    if (render !== this.renders) return;
    const heading = new Setting(containerEl).setName("Similar").setHeading();
    const explain = `Find notes by meaning. It downloads a runtime (about ${megabytes} MB) and a language model (about 135 MB) once, and runs on this computer. Your notes are never uploaded for it.`;
    const state =
      mode === "on" && kept
        ? "Similar is on."
        : mode === "on"
          ? "Similar is on, and will download when it is next needed."
          : mode === "off"
            ? "Similar is off."
            : "Semantra will ask the first time Similar is needed.";
    heading.setDesc(`${explain} ${state}`);
    const refresh = () => this.display();
    if (mode !== "on") {
      new Setting(containerEl)
        .setName("Turn on Similar")
        .addButton((button) =>
          button.setButtonText("Turn on and download").setCta().onClick(async () => {
            button.setDisabled(true);
            await similar.turnOn();
            refresh();
          }),
        );
    } else {
      new Setting(containerEl)
        .setName("Turn off Similar")
        .setDesc("Keeps what was downloaded.")
        .addButton((button) =>
          button.setButtonText("Turn off").onClick(() => {
            similar.turnOff();
            refresh();
          }),
        );
    }
    if (kept) {
      new Setting(containerEl)
        .setName("Remove the downloads")
        .setDesc("Frees the runtime and the language model. Similar asks again the next time it is needed.")
        .addButton((button) =>
          button.setButtonText("Remove").setWarning().onClick(async () => {
            button.setDisabled(true);
            await similar.remove();
            refresh();
          }),
        );
    }
  }
}
