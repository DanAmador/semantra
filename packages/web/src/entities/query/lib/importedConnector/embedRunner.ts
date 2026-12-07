import ModuleEmbedWorker from "./embed.worker.ts?worker";
import InlineEmbedWorker from "./embed.worker.ts?worker&inline";
import { embedNotice, noticedRunner } from "./embedNotice";
import type { EmbedProgress } from "./embedProgress";
import { embedTasksWith } from "./embedTasks";

import { createTaskRunner, whereWorkersRun, type TaskError } from "@/shared/lib/offThread";

/** An embedding's error, back on this thread with its name and message. */
const revive = (error: TaskError): Error => {
  const revived = new Error(error.message);
  revived.name = error.name;
  return revived;
};

/**
 * `embedTasks` on the embed Worker (in this thread where there is none), the first start of a session
 * announced by `embedNotice.ts` as on the host path. `meaning.ts` imports this
 * module only when it first embeds, so the inline Worker, which carries the model's library, is
 * never in the bundle a page loads up front.
 */
const say = (progress: unknown) => embedNotice.progress(progress as EmbedProgress);

export const embedRunner = noticedRunner(
  createTaskRunner(
    embedTasksWith(async () => {
      // Never reached in a build without Similar (its callers stop first, plugin spec R8); written
      // out here too, so the bundler drops the library from that build whatever imports this module.
      if (!__SEMANTRA_MEANING__) throw new Error("Similar is not in this build.");
      return import("@huggingface/transformers");
    }, say),
    // Inline (a blob) in the production build, like the read Worker; a module in dev.
    whereWorkersRun(() => (import.meta.env.PROD ? new InlineEmbedWorker() : new ModuleEmbedWorker())),
    revive,
    say,
  ),
);
