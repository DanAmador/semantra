import * as SliderPrimitive from "@radix-ui/react-slider";

import { Row } from "./MenuRow";

import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import {
  TERRITORY_REACH_MAX,
  TERRITORY_REACH_MIN,
  TERRITORY_REACH_STEP,
  selectOutlineHeld,
  selectTerritoryReach,
  setTerritoryReach,
} from "@/features/scene/graph/view/Graph/Territories/territoryQuery";

/**
 * A compact named slider with its value on the right. Radix names the slider
 * by its THUMB (role="slider"), which the shared Slider does not expose, so
 * this one is built directly.
 */
export const NamedSlider = ({
  name,
  value,
  min,
  max,
  step,
  onValueChange,
  display,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onValueChange: (value: number) => void;
  display: string;
}) => (
  <div className="flex w-36 items-center gap-2">
    <SliderPrimitive.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={([next]) => {
        if (next !== undefined) onValueChange(next);
      }}
      className="relative flex w-full touch-none select-none items-center max-sm:min-h-[40px]"
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-slate-800">
        <SliderPrimitive.Range className="absolute h-full bg-white/30" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={name}
        className="block h-4 w-4 rounded-full border-2 border-white/30 bg-slate-700 shadow transition-colors hover:bg-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
      />
    </SliderPrimitive.Root>
    <span className="w-7 shrink-0 text-right font-mono text-xs text-slate-400">{display}</span>
  </div>
);

/**
 * How far territories reach (#115). Territories draw the Grouping holding the Outline switch
 * (#124), so their on/off lives on that Grouping line, not here; the reach is a per-scene setting
 * on its own query entry, shown only while something is outlined. It lives in the Group menu
 * (scene-ux R18).
 */
export const TerritoryReachRow = () => {
  const outlined = useQueryProjection(selectOutlineHeld);
  const reach = useQueryProjection(selectTerritoryReach);
  if (!outlined) return null;
  return (
    <Row label="Territory reach">
      <NamedSlider
        name="Territory reach"
        value={reach}
        min={TERRITORY_REACH_MIN}
        max={TERRITORY_REACH_MAX}
        step={TERRITORY_REACH_STEP}
        onValueChange={setTerritoryReach}
        display={`${reach.toFixed(1)}x`}
      />
    </Row>
  );
};
