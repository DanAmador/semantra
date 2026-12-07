/// <reference lib="webworker" />
import { groupingAlgorithmTasks } from "./groupingAlgorithmTasks";

import { serveTasks } from "@/shared/lib/offThread";

// Runs the Grouping algorithms (louvain, components, k-core) off the main thread (`groupingAlgorithmTasks.ts`).
serveTasks(groupingAlgorithmTasks);
