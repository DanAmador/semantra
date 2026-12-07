import * as React from "react";

import { PHONE_HIT_AREA } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";

/**
 * Floating "segmented pill" chrome (today `SimulationModeSwitcher`, the layout
 * presets corner). Single source of truth for the wrapper/item classes.
 */
export const SEGMENTED_PILL_WRAPPER =
  "flex items-center gap-1 rounded-full border border-white/15 bg-slate-900/80 backdrop-blur-sm shadow-lg p-1 max-[480px]:gap-[10.5px]";

/**
 * Lighter, near-transparent alternative to `SEGMENTED_PILL_WRAPPER` for HUD controls composed
 * directly over the canvas. Omits sizing/padding/text-color, those vary per adopting site.
 */
export const SEGMENTED_PILL_WRAPPER_GLASS =
  "flex items-center gap-1 rounded-full border border-white/10 bg-white/5";

export const SEGMENTED_PILL_ITEM = `h-9 w-9 rounded-full border-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${PHONE_HIT_AREA}`;

export interface SegmentedPillProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * `solid` (default) = the elevated dark panel (`SEGMENTED_PILL_WRAPPER`).
   * `glass` = the lighter HUD tint (`SEGMENTED_PILL_WRAPPER_GLASS`).
   */
  tone?: "solid" | "glass"
}

/** Pill container as a `div`; forwards ref + props so it composes with a Radix `asChild` trigger. */
export const SegmentedPill = React.forwardRef<HTMLDivElement, SegmentedPillProps>(
  ({ className, tone = "solid", ...props }, ref) => (
    <div
      ref={ref}
      className={cn(tone === "glass" ? SEGMENTED_PILL_WRAPPER_GLASS : SEGMENTED_PILL_WRAPPER, className)}
      {...props}
    />
  ),
);
SegmentedPill.displayName = "SegmentedPill";
