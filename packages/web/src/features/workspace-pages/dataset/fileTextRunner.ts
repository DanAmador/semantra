import ModuleFileTextWorker from "./fileText.worker.ts?worker";
import InlineFileTextWorker from "./fileText.worker.ts?worker&inline";
import { fileTextTasks, type WrittenSize } from "./fileTextTasks";

import { createTaskRunner, whereWorkersRun, type TaskError } from "@/shared/lib/offThread";

const revive = (error: TaskError): Error => {
  const revived = new Error(error.message);
  revived.name = error.name;
  return revived;
};

/** `fileTextTasks` on their own Worker (in this thread where there is none). */
const fileTextRunner = createTaskRunner(
  fileTextTasks,
  // Inline (a blob) in the production build, like the read Worker; a module in dev.
  whereWorkersRun(() => (import.meta.env.PROD ? new InlineFileTextWorker() : new ModuleFileTextWorker())),
  revive,
);

/** Ends the file-text Worker; the next measure starts a new one (F23, the app leaving its host). */
export const stopFileTextRunner = (): void => fileTextRunner.stop();

/** One measure per file, however often its viewer mounts: the file object stands for its text. */
const measured = new WeakMap<object, Promise<WrittenSize>>();

/**
 * A Dataset's file written out again whole, measured off the main thread (#205): its size in
 * bytes and its lines, kept while the Dataset holds the file (the text itself is not). One that
 * failed is tried again the next time it is asked for.
 */
export const writtenSize = (file: { json: unknown }): Promise<WrittenSize> => {
  let measuring = measured.get(file);
  if (!measuring) {
    measuring = fileTextRunner.run("measure", { json: file.json });
    measured.set(file, measuring);
    measuring.catch(() => measured.delete(file));
  }
  return measuring;
};

/** A Dataset's file written out again whole, off the main thread, to save: written each time it is asked for. */
export const writtenFile = (file: { json: unknown }): Promise<Blob> => fileTextRunner.run("writeOut", { json: file.json });
