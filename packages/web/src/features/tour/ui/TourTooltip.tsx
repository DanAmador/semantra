import type { TooltipRenderProps } from "react-joyride";

/**
 * Our chrome, not Joyride's. Joyride ships no CSS into this app: it supplies
 * positioning and lifecycle only, so it could be replaced without touching a
 * single stored document.
 */
export interface TourTooltipProps extends TooltipRenderProps {
  /** False disables Next. Skip stays live so a gate is never a trap. */
  gateSatisfied?: boolean;
  /** Copy shown under the body while the beat's queries are still running. */
  pendingLabel?: string | null;
}

export const TourTooltip = ({
  step,
  index,
  size,
  isLastStep,
  backProps,
  primaryProps,
  skipProps,
  tooltipProps,
  gateSatisfied = true,
  pendingLabel = null,
}: TourTooltipProps) => (
  <div
    {...tooltipProps}
    role="dialog"
    aria-label={String(step.title ?? "Guided tour")}
    className="w-[22rem] rounded-xl border border-slate-700 bg-slate-900/95 p-4 text-slate-100 shadow-2xl shadow-black/60 backdrop-blur-md"
  >
    <p className="text-[11px] uppercase tracking-wider text-slate-400">
      {index + 1} of {size}
    </p>
    <h2 className="mt-1 text-[15px] font-semibold text-slate-50">{step.title}</h2>
    <p className="mt-2 text-[13px] leading-relaxed text-slate-300">{step.content}</p>

    {pendingLabel ? (
      <p className="mt-2 text-[12px] text-amber-300/90" aria-live="polite">
        {pendingLabel}
      </p>
    ) : null}

    <div className="mt-4 flex items-center justify-between gap-2">
      <button
        type="button"
        {...skipProps}
        className="rounded-md px-2 py-1 text-[12px] text-slate-400 transition-colors hover:text-slate-200"
      >
        Skip
      </button>
      <div className="flex items-center gap-2">
        {index > 0 ? (
          <button
            type="button"
            {...backProps}
            className="rounded-md border border-slate-700 px-2.5 py-1 text-[12px] text-slate-300 transition-colors hover:bg-slate-800"
          >
            Back
          </button>
        ) : null}
        <button
          type="button"
          {...primaryProps}
          disabled={!gateSatisfied}
          className="rounded-md bg-amber-500 px-3 py-1 text-[12px] font-medium text-slate-950 transition-opacity hover:bg-amber-400 disabled:opacity-40"
        >
          {isLastStep ? "Finish" : "Next"}
        </button>
      </div>
    </div>
  </div>
);
