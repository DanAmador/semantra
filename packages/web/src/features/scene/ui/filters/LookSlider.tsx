import { useId } from "react";

import { Slider } from "@/shared/ui";

/** One setting of the look: its name, its value as words, and a slider. */
export const LookSlider = ({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3 text-[11px]">
        <span id={id} className="font-medium text-slate-300">
          {label}
        </span>
        <span className="font-mono text-slate-400">{format(value)}</span>
      </div>
      <Slider
        aria-labelledby={id}
        thumbLabel={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => {
          if (typeof next === "number") onChange(next);
        }}
      />
    </div>
  );
};

export const formatTimes = (value: number): string => `${value.toFixed(2).replace(/0$/, "")}×`;
export const formatPercent = (value: number): string => `${Math.round(value * 100)}%`;
