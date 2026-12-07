import { JobRow, JobTray } from "./JobList";

import { useActiveJobs, useJobsWithCards } from "@/features/workspace/hooks/useActiveJobs";
import { jobRuntime } from "@/shared/jobs/jobRuntime";

/**
 * The Scene's one jobs popup (070): every app-level job (an import, from a drop on the Scene, Add
 * data, a sample or an Expand) in the jobs pill's look, mounted once in the Scene's bottom-right zone
 * above the pill, so it never covers the Panels. A running import shows its spinner,
 * how far it has got and a bar once the total is known; a finished one what it made, until its grace
 * window clears it, and an error or a note until it is dismissed. A source's own jobs stay in its pill.
 * A card waits until a job has run two seconds (130): an import that ends sooner is told by the Scene's
 * "Added" chip alone.
 */
export const JobsPopup = () => {
  const jobs = useJobsWithCards(useActiveJobs(null).filter((job) => job.target.type === "app"));
  if (jobs.length === 0) return null;
  return (
    <div role="status" aria-label="Imports" className="pointer-events-none flex flex-col items-end">
      <JobTray>
        {jobs.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            title={job.label ?? "Import"}
            titleClassName="font-sans text-xs text-slate-200"
            onDismiss={() => jobRuntime.dismiss(job.id)}
          />
        ))}
      </JobTray>
    </div>
  );
};
