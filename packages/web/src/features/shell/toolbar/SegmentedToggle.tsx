import type { ComponentType, ReactNode } from "react";

import { cn } from "@/shared/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui";

export interface SegmentedOption<T extends string> {
  value: T;
  /** Visible text. */
  label: ReactNode;
  /** Accessible name, when the visible text is not enough on its own. */
  ariaLabel?: string;
  icon?: ComponentType<{ className?: string }>;
  title?: string;
}

/**
 * A small single-choice segmented control (Radix toggle group, so each option
 * is a radio with arrow-key movement). Used by the toolbar's 2D/3D switch and
 * the View menu's camera, hover and layout choices.
 */
export const SegmentedToggle = <T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel,
  size = "sm",
  className,
  rovingFocus = true,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
  ariaLabel: string;
  size?: "sm" | "md";
  className?: string;
  /**
   * Arrow keys move between the options (Radix roving focus). Off inside the
   * scene toolbar, whose own arrow keys step across every control.
   */
  rovingFocus?: boolean;
}) => (
  <ToggleGroup
    type="single"
    rovingFocus={rovingFocus}
    value={value}
    onValueChange={(next) => {
      // Radix reports "" when the active item is clicked again; a segmented
      // control always keeps one choice.
      if (next) onValueChange(next as T);
    }}
    // Radix gives each single-choice item role="radio"; the container is their radio group.
    role="radiogroup"
    aria-label={ariaLabel}
    className={cn(
      "flex items-center gap-0.5 rounded-lg border border-white/10 bg-slate-950/60 p-0.5",
      className,
    )}
  >
    {options.map(({ value: optionValue, label, ariaLabel: optionAriaLabel, icon: Icon, title }) => (
      <ToggleGroupItem
        key={optionValue}
        value={optionValue}
        aria-label={optionAriaLabel}
        title={title}
        className={cn(
          "flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border-0 px-2 font-medium text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-100",
          "data-[state=on]:bg-white/15 data-[state=on]:text-slate-50 data-[state=on]:shadow-sm",
          size === "sm" ? "h-7 text-xs" : "h-8 text-sm",
        )}
      >
        {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" /> : null}
        <span className="truncate">{label}</span>
      </ToggleGroupItem>
    ))}
  </ToggleGroup>
);
