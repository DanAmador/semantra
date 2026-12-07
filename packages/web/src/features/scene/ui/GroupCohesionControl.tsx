import * as SliderPrimitive from "@radix-ui/react-slider";

import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { selectArrangeLineKey } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { cn } from "@/shared/lib/utils";
import { useSimulationConfigStore } from "@/shared/store";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui";

const COHESION_STEP = 0.05;

/** Whether a layout pulls by Groups now: the Cluster preset (always), or Force with a Grouping holding Arrange. */
const useCohesionApplies = (): boolean => {
  const layoutMode = useSimulationStore((state) => state.layoutMode);
  const arrangeLineKey = useQueryProjection(selectArrangeLineKey);
  return layoutMode === "cluster" || (layoutMode === "force" && arrangeLineKey !== "");
};

/**
 * The group cohesion knob (#116), in the layout corner's More layouts menu: how tightly
 * each Group holds together. Shown only while a layout pulls by Groups: the Cluster preset
 * (always), or Force with a Grouping holding Arrange. Its value is saved with the workspace
 * (`groupCohesion01`); the middle leaves the presets as tuned.
 */
export const GroupCohesionControl = ({ inMenu = false }: { inMenu?: boolean }) => {
  const applies = useCohesionApplies();
  const cohesion = useSimulationConfigStore((state) => state.groupCohesion01);
  const setCohesion = useSimulationConfigStore((state) => state.setGroupCohesion01);

  if (!applies) return null;

  return (
    <>
      {inMenu ? null : <div aria-hidden className="mx-0.5 h-5 w-px bg-white/10" />}
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            className={cn(
              "flex items-center gap-2",
              inMenu ? "mt-1 border-t border-white/10 px-2 pb-1 pt-2" : "pl-1 pr-2",
            )}
          >
            <span className="text-[11px] text-slate-400">Cohesion</span>
            <SliderPrimitive.Root
              value={[cohesion]}
              min={0}
              max={1}
              step={COHESION_STEP}
              onValueChange={([next]) => {
                if (next !== undefined) setCohesion(next);
              }}
              className={cn("relative flex touch-none select-none items-center", inMenu ? "flex-1" : "w-20")}
            >
              <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-slate-800">
                <SliderPrimitive.Range className="absolute h-full bg-white/30" />
              </SliderPrimitive.Track>
              <SliderPrimitive.Thumb
                aria-label="Group cohesion"
                className="block h-4 w-4 rounded-full border-2 border-white/30 bg-slate-700 shadow transition-colors hover:bg-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
              />
            </SliderPrimitive.Root>
          </div>
        </TooltipTrigger>
        <TooltipContent side="top" className="border-white/15 bg-slate-900/95 text-white backdrop-blur-sm">
          <div className="text-xs font-semibold">Cohesion</div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            How tightly each Group holds together. Right keeps Groups compact and apart.
          </div>
        </TooltipContent>
      </Tooltip>
    </>
  );
};
