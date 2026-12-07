import { NodeLinkParseError } from "@semantra/core";

import { ImportedFileError } from "./errors";
import ModuleReadWorker from "./read.worker.ts?worker";
import InlineReadWorker from "./read.worker.ts?worker&inline";
import { readTasks } from "./readTasks";

import { createTaskRunner, whereWorkersRun, type TaskError } from "@/shared/lib/offThread";

/** A read's error, back on this thread as the same kind of error. */
const revive = (error: TaskError): Error => {
  if (error.name === "ImportedFileError") return new ImportedFileError(error.message);
  if (error.name === "NodeLinkParseError") return new NodeLinkParseError(error.message);
  const revived = new Error(error.message);
  revived.name = error.name;
  return revived;
};

/** `readTasks` on the read Worker (in this thread where there is none). */
export const readRunner = createTaskRunner(
  readTasks,
  // Inline (a blob) in the production build, like the simulation's worker; a module in dev.
  whereWorkersRun(() => (import.meta.env.PROD ? new InlineReadWorker() : new ModuleReadWorker())),
  revive
);
