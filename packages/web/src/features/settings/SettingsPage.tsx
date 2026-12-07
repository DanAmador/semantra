import { SETTINGS_COPY } from "./settingsCopy";
import {
  currentSettingsAbilities,
  SETTINGS_SECTIONS,
  visibleSettingsSections,
  type SettingsAbilities,
  type SettingsSection,
} from "./settingsSections";

import { Workbench } from "@/features/shell/workbench/Workbench";
import { Card, CardContent } from "@/shared/ui/primitives/card";

/**
 * Settings (#178, #160 ruling 12): open to everyone, signed in or not, and in the static demo.
 * One Card per section of `SETTINGS_SECTIONS` that says it shows here (#172). It is a Workbench page and imports
 * nothing of the Scene, so opening it on its own loads none of the canvas.
 */
export const SettingsPage = ({
  sections = SETTINGS_SECTIONS,
  abilities = currentSettingsAbilities(),
}: {
  sections?: readonly SettingsSection[];
  abilities?: SettingsAbilities;
}) => (
  <Workbench title={SETTINGS_COPY.title}>
    {visibleSettingsSections(sections, abilities).map(({ id, component: Component }) => (
      <Card key={id} data-settings-section={id}>
        <CardContent className="p-6">
          <Component />
        </CardContent>
      </Card>
    ))}
  </Workbench>
);
