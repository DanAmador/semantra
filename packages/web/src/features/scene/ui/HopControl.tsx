import { Minus, Plus } from "lucide-react";
import { forwardRef } from "react";

import { clamp } from "@/shared/lib/math";
import { cn } from "@/shared/lib/utils";
import { Input } from "@/shared/ui";
import { IconButton } from "@/shared/ui/primitives/icon-button";
import { SegmentedPill } from "@/shared/ui/primitives/segmented-pill";

export interface HopControlProps {
  value: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  label?: string;
}

const clampValue = (value: number, min?: number, max?: number) => {
  if (Number.isNaN(value)) return min ?? 0;
  if (typeof min === "number" && typeof max === "number") {
    return clamp(value, min, max);
  }
  if (typeof min === "number" && value < min) return min;
  if (typeof max === "number" && value > max) return max;
  return value;
};

export const HopControl = forwardRef<HTMLDivElement, HopControlProps>(
  (
    {
      className,
      value,
      onValueChange,
      min,
      max,
      step = 1,
      disabled,
      label = "HOP",
      ...props
    },
    ref
  ) => {
    const clampedValue = clampValue(value, min, max);
    const canDecrement = !disabled && (typeof min !== "number" || clampedValue > min);
    const canIncrement = !disabled && (typeof max !== "number" || clampedValue < max);

    const applyChange = (next: number) => {
      const clamped = clampValue(next, min, max);
      onValueChange?.(clamped);
    };

    return (
      <SegmentedPill
        ref={ref}
        tone="glass"
        className={cn(
          "inline-flex h-8 px-1 text-slate-100",
          disabled && "opacity-60",
          className
        )}
        {...props}
      >
        <IconButton
          icon={Minus}
          label="Decrease"
          size="xs"
          round
          onClick={() => applyChange(clampedValue - step)}
          disabled={!canDecrement}
          className={cn(
            "text-slate-200 hover:bg-white/10 hover:text-slate-200",
            !canDecrement && "opacity-40"
          )}
          iconClassName="h-3 w-3"
        />
        <div className="flex min-w-0 flex-col items-center justify-center leading-tight">
          <span className="text-[7px] font-semibold uppercase tracking-wider text-slate-400 leading-none">
            {label}
          </span>
          <Input
            type="number"
            aria-label="Neighborhood hops"
            value={clampedValue}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (Number.isNaN(next)) return;
              applyChange(next);
            }}
            className="h-4 w-8 border-0 bg-transparent px-0 py-0 text-center text-xs font-semibold leading-none text-slate-100 shadow-none ring-0 [appearance:textfield] focus-visible:ring-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </div>
        <IconButton
          icon={Plus}
          label="Increase"
          size="xs"
          round
          onClick={() => applyChange(clampedValue + step)}
          disabled={!canIncrement}
          className={cn(
            "text-slate-200 hover:bg-white/10 hover:text-slate-200",
            !canIncrement && "opacity-40"
          )}
          iconClassName="h-3 w-3"
        />
      </SegmentedPill>
    );
  }
);

HopControl.displayName = "HopControl";
