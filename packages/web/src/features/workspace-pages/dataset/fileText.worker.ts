/// <reference lib="webworker" />
import { fileTextTasks } from "./fileTextTasks";

import { serveTasks } from "@/shared/lib/offThread";

// Writes a Dataset's files out again whole, off the main thread (`fileTextTasks.ts`).
serveTasks(fileTextTasks);
