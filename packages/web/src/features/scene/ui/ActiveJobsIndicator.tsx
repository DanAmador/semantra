import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clock,
  Loader2,
} from "lucide-react";
import { useState } from "react";

import { JobRow, JobTray } from "./JobList";

import {
  useActiveJobs,
  useJobsWithCards,
  type RuntimeJob,
  type RuntimeJobKind,
  type RuntimeJobState,
  type RuntimeJobTarget,
} from "@/features/workspace/hooks/useActiveJobs";
import { sinkNames } from "@/shared/lib/sinkNames";
import { cn } from "@/shared/lib/utils";

interface ActiveJobsIndicatorProps {
  sourceId: string;
}

const KIND_ORDER: RuntimeJobKind[] = [
  "restore",
  "import",
  "path",
  "expand",
  "query-run",
  "sink-score",
];

const KIND_LABEL: Record<RuntimeJobKind, string> = {
  restore: "Restore",
  import: "Import",
  path: "Path",
  expand: "Expand",
  "query-run": "Query",
  "sink-score": "Sink score",
};

const targetLabel = (target: RuntimeJobTarget): string => {
  switch (target.type) {
    case "query":
      return `@${target.handle}`;
    case "sink":
      return sinkNames().jobTarget(target.sinkQueryId);
    case "source":
      return target.sourceId ? `source:${target.sourceId}` : "source";
    case "restore":
      return "Restoring scene";
    case "app":
      return "app";
  }
};

/** Count live jobs by state, for the collapsed summary pill. */
const summarizeStates = (jobs: RuntimeJob[]): Array<[RuntimeJobState, number]> => {
  const counts = new Map<RuntimeJobState, number>();
  for (const job of jobs) counts.set(job.state, (counts.get(job.state) ?? 0) + 1);
  const order: RuntimeJobState[] = ["running", "throttled", "queued", "error"];
  return order
    .filter((state) => counts.has(state))
    .map((state) => [state, counts.get(state)!]);
};

const SUMMARY_ICON: Record<RuntimeJobState, typeof Clock> = {
  running: Loader2,
  throttled: Clock,
  queued: Clock,
  error: AlertTriangle,
  done: Check,
};

const SUMMARY_TONE: Record<RuntimeJobState, string> = {
  running: "text-sky-300",
  throttled: "text-amber-300",
  queued: "text-slate-400",
  error: "text-rose-300",
  done: "text-emerald-300",
};

/**
 * "What is running right now": unifies local jobs, named-query runs, and
 * sink-score fetches into one list. Collapsed by default to a compact state-count
 * pill (so throttled bursts can't bury the canvas); click to expand grouped detail.
 */
export const ActiveJobsIndicator = ({ sourceId }: ActiveJobsIndicatorProps) => {
  const jobs = useActiveJobs(sourceId);
  const [expanded, setExpanded] = useState(false);
  // App-level jobs (imports) are the Scene's jobs popup's, not a source's (070).
  const liveJobs = useJobsWithCards(jobs).filter((job) => job.state !== "done" && job.target.type !== "app");

  if (liveJobs.length === 0) return null;

  const stateSummary = summarizeStates(liveJobs);

  // The sink re-score action must be reachable without expanding the tray, or it
  // can get buried behind a burst of throttled/error sink jobs. Scoped to the
  // queued sink-score staleness job only; other kinds keep the expand-to-see behavior.
  const stalenessAction = liveJobs.find(
    (job) => job.kind === "sink-score" && job.state === "queued" && job.action
  )?.action;

  const byKind = new Map<RuntimeJobKind, RuntimeJob[]>();
  for (const job of liveJobs) {
    const bucket = byKind.get(job.kind);
    if (bucket) bucket.push(job);
    else byKind.set(job.kind, [job]);
  }

  return (
    // Placed by the scene's bottom-right layout zone (#83); the tray opens upward.
    <div className="pointer-events-none flex flex-col items-end gap-1.5">
      {expanded && (
        <JobTray>
          {KIND_ORDER.filter((kind) => byKind.has(kind)).map((kind) => (
            <div key={kind} className="flex flex-col gap-1">
              <div className="font-medium text-amber-400">
                {kind === "sink-score" ? sinkNames().score : KIND_LABEL[kind]}
                <span className="ml-1 text-slate-500">
                  ({byKind.get(kind)!.length})
                </span>
              </div>
              {byKind.get(kind)!.map((job) => (
                <JobRow key={job.id} job={job} title={targetLabel(job.target)} />
              ))}
            </div>
          ))}
        </JobTray>
      )}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="pointer-events-auto flex items-center gap-2 rounded-full border border-amber-800/60 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 shadow-lg backdrop-blur-sm transition-colors hover:bg-slate-800/90"
        >
          <span className="font-medium text-amber-400">
            {liveJobs.length} {liveJobs.length === 1 ? "job" : "jobs"}
          </span>
          {stateSummary.map(([state, count]) => {
            const Icon = SUMMARY_ICON[state];
            return (
              <span
                key={state}
                className={cn(
                  "inline-flex items-center gap-1",
                  SUMMARY_TONE[state]
                )}
              >
                <Icon
                  className={cn(
                    "h-3 w-3",
                    state === "running" && "animate-spin"
                  )}
                />
                {count}
              </span>
            );
          })}
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 text-slate-400 transition-transform",
              expanded && "rotate-180"
            )}
          />
        </button>
        {stalenessAction && (
          <button
            type="button"
            onClick={stalenessAction.run}
            className="pointer-events-auto flex items-center gap-1 rounded-full border border-amber-700/60 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 shadow-lg backdrop-blur-sm transition-colors hover:bg-amber-500/20"
          >
            {stalenessAction.label}
          </button>
        )}
      </div>
    </div>
  );
};
