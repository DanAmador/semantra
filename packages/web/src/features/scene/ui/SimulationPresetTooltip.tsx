import type { SimulationPreset } from "@/shared/types/simulation";
import { TooltipContent } from "@/shared/ui";

/** Preset name/description tooltip payload, shared by both preset branches of `SimulationModeSwitcher`. */
export const SimulationPresetTooltip = ({
  preset,
}: {
  preset: SimulationPreset;
}) => (
  <TooltipContent
    side="top"
    className="border-white/15 bg-slate-900/95 text-white backdrop-blur-sm"
  >
    <div>
      <div className="text-xs font-semibold">{preset.label}</div>
      {preset.description && (
        <div className="mt-0.5 text-[10px] text-slate-400">
          {preset.description}
        </div>
      )}
    </div>
  </TooltipContent>
);
