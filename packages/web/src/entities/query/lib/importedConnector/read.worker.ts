/// <reference lib="webworker" />
import { readTasks } from "./readTasks";

import { serveTasks } from "@/shared/lib/offThread";

// Reads dropped files and Mapping corrections, and indexes a proof map, off the main thread (`readTasks.ts`).
serveTasks(readTasks);
