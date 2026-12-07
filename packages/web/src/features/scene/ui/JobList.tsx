import { AlertTriangle, Check, Clock, X } from "lucide-react";
import type { ReactNode } from "react";

import type { RuntimeJob, RuntimeJobState } from "@/features/workspace/hooks/useActiveJobs";
import type { LocalJobResult } from "@/shared/jobs/useLocalJobStore";
import { cn } from "@/shared/lib/utils";
import { StatusChip } from "@/shared/ui/primitives/status-chip";

/**
 * The jobs' one look (070): the tray, its rows and their state chips, drawn by a source's jobs pill
 * (`ActiveJobsIndicator`) and by the Scene's jobs popup (`JobsPopup`) alike.
 */

export const StateChip = ({ job }: { job: RuntimeJob }) => {
  const state: RuntimeJobState = job.state;
  if (state === "running") {
    // Display-only StateChip branch: bare chrome + sky tone. bg-transparent cancels
    // the tint (no background, only colored text/icon); text-xs restores the 12px
    // size the bare span previously inherited (StatusChip's own base is 11px).
    return (
      <StatusChip
        chrome="bare"
        tone="sky"
        spinning
        iconClassName="h-3 w-3"
        label="running"
        className="bg-transparent text-xs"
      />
    );
  }
  if (state === "throttled") {
    const retrySeconds =
      job.error?.retryAt !== undefined
        ? Math.max(0, Math.ceil((job.error.retryAt - Date.now()) / 1000))
        : undefined;
    return (
      <span className="inline-flex items-center gap-1 text-amber-300">
        <Clock className="h-3 w-3" />
        {retrySeconds !== undefined ? `retry in ${retrySeconds}s` : "throttled"}
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="inline-flex items-center gap-1 text-rose-300">
        <AlertTriangle className="h-3 w-3" />
        error
      </span>
    );
  }
  if (state === "queued") {
    return (
      <span className="inline-flex items-center gap-1 text-slate-400">
        <Clock className="h-3 w-3" />
        queued
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-emerald-300">
      <Check className="h-3 w-3" />
      done
    </span>
  );
};

const plural = (count: number, one: string): string =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : `${one}s`}`;

/** What a finished job made, worded for people ("1 Dataset, 1,200 nodes"); null when it said nothing. */
export const resultWords = (result: LocalJobResult | undefined): string | null => {
  if (!result) return null;
  const parts: string[] = [];
  if (result.datasetsCount !== undefined) parts.push(plural(result.datasetsCount, "Dataset"));
  if (result.nodesCount !== undefined) parts.push(plural(result.nodesCount, "node"));
  return parts.length > 0 ? parts.join(", ") : null;
};

/** How far a running job has got: its own words when it has them, else the count. */
const progressWords = ({ completed, total, message }: NonNullable<RuntimeJob["progress"]>): string | null => {
  if (message) return message;
  if (completed !== undefined && total !== undefined) return `${completed.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
  return null;
};

interface JobRowProps {
  job: RuntimeJob;
  /** The row's name: a source's list names the target, the popup the job's own label. */
  title: string;
  titleClassName?: string;
  /** Offered on a finished job only: a running one cannot be taken off the list. */
  onDismiss?: () => void;
}

/** One job: its name and state, then how far it has got, what it made, what it left out or why it failed. */
export const JobRow = ({ job, title, titleClassName, onDismiss }: JobRowProps) => {
  const finished = job.state === "done" || job.state === "error";
  const progress = job.state === "running" && job.progress ? job.progress : undefined;
  const progressLine = progress ? progressWords(progress) : null;
  const barTotal = progress?.total !== undefined && progress.total > 0 ? progress.total : undefined;
  const made = job.state === "done" ? resultWords(job.result) : null;
  return (
    <div className="flex flex-col gap-1 pl-2">
      <div className="flex items-center justify-between gap-3 text-slate-400">
        <span className={cn("min-w-0 truncate font-mono text-[10px]", titleClassName)}>{title}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <StateChip job={job} />
          {finished && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={`Dismiss ${title}`}
              className="pointer-events-auto rounded-full p-0.5 text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-200"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      </div>
      {progressLine && <div className="text-[11px] text-slate-400">{progressLine}</div>}
      {barTotal !== undefined && (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={barTotal}
          aria-valuenow={progress?.completed ?? 0}
          aria-label={`${title} progress`}
          className="h-0.5 w-full overflow-hidden rounded-full bg-slate-700/80"
        >
          <div
            className="h-full rounded-full bg-sky-400 transition-[width]"
            style={{ width: `${Math.min(100, ((progress?.completed ?? 0) / barTotal) * 100)}%` }}
          />
        </div>
      )}
      {made && <div className="text-[11px] text-emerald-300/90">{made}</div>}
      {job.state === "error" && job.error?.message && (
        <div className="text-[11px] text-rose-300/90">{job.error.message}</div>
      )}
      {job.note && <div className="text-[11px] text-amber-300/90">{job.note}</div>}
      {job.action && (
        <button
          type="button"
          onClick={job.action.run}
          className="self-start rounded-full border border-amber-700/60 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300 transition-colors hover:bg-amber-500/20"
        >
          {job.action.label}
        </button>
      )}
    </div>
  );
};

/** The tray the rows sit in: the jobs pill's look, opening upward from the bottom-right corner. */
export const JobTray = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div
    className={cn(
      "pointer-events-auto flex max-h-40 min-w-[min(220px,100%)] max-w-sm flex-col gap-1.5 overflow-y-auto rounded-2xl border border-amber-800/60 bg-slate-900/90 px-4 py-2.5 text-xs text-slate-200 shadow-lg backdrop-blur-sm",
      className
    )}
  >
    {children}
  </div>
);
