/// <reference lib="webworker" />
// First: a host built on Electron shows a Worker Node's `process`, which sends the library down its Node path.
import "./hostEmbedPrelude";
import * as transformers from "@huggingface/transformers";

import { embedTasksWith } from "./embedTasks";

import { postProgress, serveTasks } from "@/shared/lib/offThread";

// Loads the Corpus search model and embeds searches off the main thread (`embedTasks.ts`).
serveTasks(embedTasksWith(async () => transformers, (progress) => postProgress(progress)));
