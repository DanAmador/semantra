import { AlertTriangle, Check, CornerDownLeft, Loader2, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

import type { PlannerState } from "./plannerStore";

import { cn } from "@/shared/lib/utils";

/**
 * The plan, shown before anything runs (spec "Palette and card"): what the planner is doing while
 * it plans; then the plan's title and sentence, each step in plain words, the steps that cannot
 * run here and why, and what the request named that this Scene does not have. Enter runs, Escape
 * goes back to the list. A failure says what happened, never which model was asked.
 */

interface PlanCardProps {
  state: Exclude<PlannerState, { phase: "idle" }>;
  onRun: () => void;
  onBack: () => void;
  onRetry: () => void;
}

const Key = ({ children }: { children: string }) => (
  <kbd className="rounded border border-slate-700 bg-slate-900 px-1 font-mono text-[10px] text-slate-400">{children}</kbd>
);

const actionClass =
  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50";

export const PlanCard = ({ state, onRun, onBack, onRetry }: PlanCardProps) => {
  const backButton = (
    <button
      type="button"
      onClick={onBack}
      className={cn(actionClass, "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800")}
    >
      Back <Key>Esc</Key>
    </button>
  );

  return (
    <section
      aria-label="Plan"
      aria-live="polite"
      data-testid="plan-card"
      className="flex flex-col gap-3 border-t border-slate-800/80 px-4 py-3 text-sm text-slate-200"
    >
      <p className="flex items-center gap-1.5 text-[11px] text-sky-300/90">
        <Sparkles className="h-3 w-3" aria-hidden />
        <span className="truncate">Asked: “{state.prompt}”</span>
      </p>

      {state.phase === "planning" && (
        <div className="flex items-center gap-2 text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-sky-300" aria-hidden />
          <span>{state.status}…</span>
          <span className="ml-auto">{backButton}</span>
        </div>
      )}

      {state.phase === "error" && (
        <div className="flex flex-col gap-2">
          <p className="flex items-start gap-2 text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {state.message}
          </p>
          <div className="flex justify-end gap-2">
            {backButton}
            <button
              type="button"
              onClick={onRetry}
              className={cn(actionClass, "border-sky-500/60 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25")}
            >
              Try again <Key>↵</Key>
            </button>
          </div>
        </div>
      )}

      {state.phase === "ready" && <ReadyPlan state={state} onRun={onRun} backButton={backButton} />}
    </section>
  );
};

const ReadyPlan = ({
  state,
  onRun,
  backButton,
}: {
  state: Extract<PlannerState, { phase: "ready" }>;
  onRun: () => void;
  backButton: ReactNode;
}) => {
  const { plan, compiled } = state;
  const compiledByIndex = new Map(compiled.steps.map((step) => [step.index, step]));
  const problemByIndex = new Map(compiled.diagnostics.map((diagnostic) => [diagnostic.step, diagnostic.message]));
  const runnable = compiled.steps.length;

  return (
    <div className="flex flex-col gap-2.5">
      <div>
        <h3 className="text-[13px] font-semibold text-slate-100">{plan.label}</h3>
        {plan.explanation && <p className="text-[12px] text-slate-400">{plan.explanation}</p>}
      </div>

      {plan.steps.length > 0 ? (
        <ol className="flex flex-col gap-1">
          {plan.steps.map((_, index) => {
            const step = compiledByIndex.get(index);
            const problem = problemByIndex.get(index);
            return (
              <li key={index} className="flex items-start gap-2 text-[12px]">
                {step ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-label="Will run" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-label="Will not run" />
                )}
                <span className={step ? "text-slate-200" : "text-amber-200/90"}>
                  {step ? step.summary : `Skipped. ${problem ?? "It cannot run here."}`}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-[12px] text-slate-400">The plan has no steps.</p>
      )}

      {plan.unresolved.length > 0 && (
        <p className="text-[11px] text-amber-200/80">Not in this Scene: {plan.unresolved.join(", ")}</p>
      )}
      {plan.warnings.map((warning) => (
        <p key={warning} className="text-[11px] text-slate-400">
          {warning}
        </p>
      ))}

      <div className="flex items-center justify-end gap-2">
        {runnable === 0 && <span className="mr-auto text-[11px] text-slate-500">Nothing in this plan can run here.</span>}
        {backButton}
        <button
          type="button"
          onClick={onRun}
          disabled={runnable === 0}
          className={cn(actionClass, "border-violet-500/60 bg-violet-500/15 text-violet-100 hover:bg-violet-500/25")}
        >
          <CornerDownLeft className="h-3 w-3" aria-hidden />
          Run {runnable === plan.steps.length ? "plan" : `${runnable} of ${plan.steps.length} steps`} <Key>↵</Key>
        </button>
      </div>
    </div>
  );
};
