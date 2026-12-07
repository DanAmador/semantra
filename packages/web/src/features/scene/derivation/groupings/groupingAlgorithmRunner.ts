import ModuleGroupingWorker from "./groupingAlgorithms.worker.ts?worker";
import InlineGroupingWorker from "./groupingAlgorithms.worker.ts?worker&inline";
import { groupingAlgorithmTasks } from "./groupingAlgorithmTasks";

import { createTaskRunner, whereWorkersRun, type TaskError } from "@/shared/lib/offThread";

const revive = (error: TaskError): Error => {
  const revived = new Error(error.message);
  revived.name = error.name;
  return revived;
};

/** `groupingAlgorithmTasks` on the grouping Worker (in this thread where there is none). */
export const groupingAlgorithmRunner = createTaskRunner(
  groupingAlgorithmTasks,
  // Inline (a blob) in the production build, like the simulation's worker; a module in dev.
  whereWorkersRun(() => (import.meta.env.PROD ? new InlineGroupingWorker() : new ModuleGroupingWorker())),
  revive
);
