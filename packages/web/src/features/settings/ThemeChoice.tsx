import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { SETTINGS_COPY } from "./settingsCopy";

import { useThemeStore, type ThemePreference } from "@/shared/lib/theme/themeStore";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/primitives/toggle-group";

const OPTIONS: readonly { value: ThemePreference; icon: LucideIcon }[] = [
  { value: "system", icon: Monitor },
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
];

const isThemePreference = (value: string): value is ThemePreference =>
  OPTIONS.some((option) => option.value === value);

/**
 * System, Light or Dark (#178), which replaced the toolbar's sun and moon button. System is the
 * default and follows the OS; choosing it again forgets the stored choice (`setPreference`). A
 * Radix toggle group, so each option is a radio and the arrow keys move between them.
 */
export const ThemeChoice = ({ labelledBy, describedBy }: { labelledBy: string; describedBy?: string }) => {
  const preference = useThemeStore((state) => state.preference);
  const setPreference = useThemeStore((state) => state.setPreference);

  return (
    <ToggleGroup
      type="single"
      value={preference}
      onValueChange={(next) => {
        // Radix reports "" when the chosen option is pressed again; a theme is always chosen.
        if (isThemePreference(next)) setPreference(next);
      }}
      // Radix gives each single-choice item role="radio"; the group is their radio group.
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="flex w-full gap-0.5 rounded-lg border border-border bg-muted p-0.5 sm:inline-flex sm:w-auto"
    >
      {OPTIONS.map(({ value, icon: Icon }) => (
        <ToggleGroupItem
          key={value}
          value={value}
          className="h-8 flex-1 gap-1.5 px-3 text-[13px] text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:ring-2 data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-sm sm:flex-none"
        >
          <Icon aria-hidden="true" />
          {SETTINGS_COPY.theme.options[value]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
};
