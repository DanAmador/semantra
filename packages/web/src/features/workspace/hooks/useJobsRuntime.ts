import { useMemo } from "react";

import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

/** The local jobs in flight, scoped to one source (`null` or `""` for every source). */
export const useJobsRuntime = (sourceId: string | null) => {
  // Select the raw object — Zustand returns the same reference when nothing
  // has changed, keeping getSnapshot stable and avoiding the infinite-loop warning.
  const jobsMap = useLocalJobStore((state) => state.jobs);

  return useMemo(() => {
    const jobs = Object.values(jobsMap).filter(
      (job) => !sourceId || (job.scope.kind === "source" && job.scope.sourceId === sourceId)
    );
    return { jobs };
  }, [jobsMap, sourceId]);
};
