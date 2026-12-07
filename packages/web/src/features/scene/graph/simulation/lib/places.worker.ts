/// <reference lib="webworker" />
import { placesTasks } from "./placesTasks";

import { serveTasks } from "@/shared/lib/offThread";

// Lays out Real places off the main thread (`placesTasks.ts`).
serveTasks(placesTasks);
