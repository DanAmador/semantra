import { Check, ChevronUp } from "lucide-react";
import { useMemo } from "react";

import { GroupCohesionControl } from "./GroupCohesionControl";
import { presetIcon } from "./presetIcons";

import { useGraphStore } from "@/entities/brain/store";
import { heightFields } from "@/features/scene/graph/simulation/lib/heightBy";
import { cn } from "@/shared/lib/utils";
import { useSimulationConfigStore } from "@/shared/store";
import type { SimulationPreset } from "@/shared/types/simulation";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui";
import { SEGMENTED_PILL_ITEM } from "@/shared/ui/primitives/segmented-pill";

export const MORE_LAYOUTS_LABEL = "More layouts";

/**
 * Height by (semantra/obsidian-demo/145): off, each node's role (five bands, Hubs at the top), or a
 * number or date field. Saved with the workspace. The fields are read when the menu opens.
 */
const HeightByControl = () => {
  const heightBy = useSimulationConfigStore((state) => state.heightBy);
  const setHeightBy = useSimulationConfigStore((state) => state.setHeightBy);
  const brain = useGraphStore((state) => state.brain);
  const fields = useMemo(() => heightFields(brain), [brain]);
  const value = heightBy === null ? "" : heightBy.by === "role" ? "role" : `field:${heightBy.field}`;
  // A saved field no node carries now stays listed, so the choice still shows.
  const listed = heightBy?.by === "field" && !fields.includes(heightBy.field) ? [heightBy.field, ...fields] : fields;
  return (
    <label className="mt-1 flex items-center gap-2 border-t border-white/10 px-2 pb-1 pt-2">
      <span className="text-[11px] text-slate-400">Height by</span>
      <select
        aria-label="Height by"
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          setHeightBy(next === "" ? null : next === "role" ? { by: "role" } : { by: "field", field: next.slice("field:".length) });
        }}
        className="h-7 min-w-0 flex-1 rounded-md border border-white/15 bg-slate-900 px-1.5 text-[12px] text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
      >
        <option value="">Off</option>
        <option value="role">Role</option>
        {listed.map((field) => (
          <option key={field} value={`field:${field}`}>
            {field}
          </option>
        ))}
      </select>
    </label>
  );
};

/**
 * The compact layout corner's sub menu (scene-ux R6): every offered preset, the active one checked,
 * the Cohesion slider when a layout pulls by Groups, and Height by. A Popover (a dialog), not a DropdownMenu, so
 * Escape closes it over the live Scene (AGENTS.md #202). A pick applies the preset and closes it.
 */
export const PresetMenu = ({
  presets,
  activePresetId,
  onPick,
  open,
  onOpenChange,
}: {
  presets: readonly SimulationPreset[];
  activePresetId: string;
  onPick: (presetId: string) => void;
  /** Controlled by the switcher, which keeps this menu and a preset's tuning popover from both standing over the Scene. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={MORE_LAYOUTS_LABEL}
          title={MORE_LAYOUTS_LABEL}
          className={cn(SEGMENTED_PILL_ITEM, "text-slate-400 hover:bg-slate-800/80 hover:text-white")}
        >
          <ChevronUp aria-hidden className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        aria-label="Layouts"
        className="w-60 border-white/15 bg-slate-900/95 p-1 text-slate-100 backdrop-blur-sm"
      >
        <div role="menu" aria-label="Layout presets" className="flex flex-col gap-0.5">
          {presets.map((preset) => {
            const Icon = presetIcon(preset);
            const checked = preset.id === activePresetId;
            return (
              <button
                key={preset.id}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                onClick={() => {
                  onOpenChange(false);
                  if (!checked) onPick(preset.id);
                }}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-slate-100 hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-none"
              >
                <Icon aria-hidden className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{preset.label}</span>
                {checked ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" /> : null}
              </button>
            );
          })}
        </div>
        <GroupCohesionControl inMenu />
        <HeightByControl />
      </PopoverContent>
    </Popover>
  );
};
