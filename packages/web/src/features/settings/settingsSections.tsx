import { useId } from "react";

import { SCENE_SETTINGS, type SceneSetting } from "./sceneSettings";
import { useSceneSettingsStore } from "./sceneSettingsStore";
import { SETTINGS_COPY } from "./settingsCopy";
import { ThemeChoice } from "./ThemeChoice";

import { useDevModeStore } from "@/shared/config/devMode";
import { getHost } from "@/shared/host/currentHost";
import { useThemeStore } from "@/shared/lib/theme/themeStore";
import { CardDescription } from "@/shared/ui/primitives/card";
import { Slider } from "@/shared/ui/primitives/slider";
import { Switch } from "@/shared/ui/primitives/switch";

/** What the page may know when it decides which sections show. Add a field when a section needs one. */
export interface SettingsAbilities {
  /** Semantra runs inside another app (Obsidian), not a tab of its own. */
  embedded: boolean;
  /** The host supplies the theme, so the app's own theme choice does nothing. */
  hostTheme: boolean;
}

export const currentSettingsAbilities = (): SettingsAbilities => {
  const embedded = getHost().kind !== "browser";
  return { embedded, hostTheme: embedded };
};

/** One Card on the Settings page. A feature adds a section by adding one line to `SETTINGS_SECTIONS`. */
export interface SettingsSection {
  id: string;
  title: string;
  component: () => React.ReactNode;
  visible: (abilities: SettingsAbilities) => boolean;
}

export const visibleSettingsSections = (
  sections: readonly SettingsSection[],
  abilities: SettingsAbilities,
): SettingsSection[] => sections.filter((section) => section.visible(abilities));

const ThemeSection = () => {
  const preference = useThemeStore((state) => state.preference);
  const systemTheme = useThemeStore((state) => state.systemTheme);
  const headingId = useId();
  const descriptionId = useId();
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h2 id={headingId} className="font-semibold leading-none tracking-tight">
          {SETTINGS_COPY.theme.heading}
        </h2>
        <CardDescription id={descriptionId}>{SETTINGS_COPY.theme.description}</CardDescription>
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:items-end">
        <ThemeChoice labelledBy={headingId} describedBy={descriptionId} />
        {preference === "system" ? (
          <p className="text-xs text-muted-foreground">{SETTINGS_COPY.theme.systemNow[systemTheme]}</p>
        ) : null}
      </div>
    </div>
  );
};

const DeveloperToolsSection = () => {
  const devMode = useDevModeStore((state) => state.devMode);
  const setDevMode = useDevModeStore((state) => state.setDevMode);
  const perfOverlay = useDevModeStore((state) => state.perfOverlayEnabled);
  const setPerfOverlay = useDevModeStore((state) => state.setPerfOverlayEnabled);
  const devHeadingId = useId();
  const devDescriptionId = useId();
  const perfHeadingId = useId();
  const perfDescriptionId = useId();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <h2 id={devHeadingId} className="font-semibold leading-none tracking-tight">
            {SETTINGS_COPY.developerTools.heading}
          </h2>
          <CardDescription id={devDescriptionId}>{SETTINGS_COPY.developerTools.description}</CardDescription>
        </div>
        <Switch
          checked={devMode}
          onCheckedChange={setDevMode}
          aria-labelledby={devHeadingId}
          aria-describedby={devDescriptionId}
        />
      </div>
      {devMode ? (
        <div className="flex flex-col gap-4 border-t pt-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h3 id={perfHeadingId} className="text-sm font-medium leading-none">
              {SETTINGS_COPY.developerTools.perfOverlay.heading}
            </h3>
            <CardDescription id={perfDescriptionId}>{SETTINGS_COPY.developerTools.perfOverlay.description}</CardDescription>
          </div>
          <Switch
            checked={perfOverlay}
            onCheckedChange={setPerfOverlay}
            aria-labelledby={perfHeadingId}
            aria-describedby={perfDescriptionId}
          />
        </div>
      ) : null}
    </div>
  );
};

const SceneSettingRow = ({ setting }: { setting: SceneSetting }) => {
  const value = useSceneSettingsStore((state) => state.values[setting.key] ?? setting.default);
  const set = useSceneSettingsStore((state) => state.set);
  const headingId = useId();
  const descriptionId = useId();
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h3 id={headingId} className="text-sm font-medium leading-none">
          {setting.label}
        </h3>
        <CardDescription id={descriptionId}>{setting.description}</CardDescription>
      </div>
      {setting.kind === "switch" ? (
        <Switch
          checked={value === true}
          onCheckedChange={(on) => set(setting.key, on)}
          aria-labelledby={headingId}
          aria-describedby={descriptionId}
        />
      ) : (
        <div className="flex w-48 items-center gap-2">
          <Slider
            thumbLabel={setting.label}
            value={[Number(value)]}
            min={setting.min}
            max={setting.max}
            step={setting.step}
            onValueChange={([next]) => next !== undefined && set(setting.key, next)}
          />
          <span className="w-10 text-right text-xs text-muted-foreground">{setting.format(Number(value))}</span>
        </div>
      )}
    </div>
  );
};

/** The Scene's look settings, drawn from the shared list (also the Obsidian tab's). A setting hides while its `whileOn` switch is off. */
export const SceneSettingsSection = ({ settings = SCENE_SETTINGS }: { settings?: readonly SceneSetting[] }) => {
  const values = useSceneSettingsStore((state) => state.values);
  const shown = settings.filter((setting) => {
    const gate = setting.kind === "slider" ? setting.whileOn : undefined;
    return gate === undefined || values[gate] === true;
  });
  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-semibold leading-none tracking-tight">{SETTINGS_COPY.scene.heading}</h2>
      {shown.map((setting) => (
        <SceneSettingRow key={setting.key} setting={setting} />
      ))}
    </div>
  );
};

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: "theme", title: SETTINGS_COPY.theme.heading, component: ThemeSection, visible: (a) => !a.hostTheme },
  { id: "scene", title: SETTINGS_COPY.scene.heading, component: () => <SceneSettingsSection />, visible: () => true },
  { id: "developer-tools", title: SETTINGS_COPY.developerTools.heading, component: DeveloperToolsSection, visible: () => true },
];
