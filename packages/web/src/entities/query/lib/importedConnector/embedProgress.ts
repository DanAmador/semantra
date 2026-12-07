/**
 * What the embed Worker says while the model loads, and the one place that turns the library's many
 * download events into at most a few updates a second. No imports: the Worker, the page and the tests
 * all read this file. Never carries note text: only the model, sizes and times.
 */

export type EmbedProgress =
  | { kind: "loading"; model: string; dtype: string }
  | { kind: "download"; loaded: number; total: number }
  | { kind: "ready"; ms: number };

/** transformers.js names a file's byte progress `progress`; every other status is not wanted here. */
interface FileEvent {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
}

/**
 * A model read from the browser's cache goes through the same events as a download, in well under a
 * second. Only a load still going after this long is said to be a download, so a warm start never
 * flashes a percent.
 */
const DOWNLOAD_AFTER_MS = 1000;
const UPDATE_EVERY_MS = 250;

/**
 * The library's `progress_callback`, sending `post` the bytes loaded and expected over every file of
 * the model (the tokenizer, the config and the weights load side by side).
 */
export const createProgressReporter = (post: (progress: EmbedProgress) => void, now: () => number = Date.now) => {
  const files = new Map<string, { loaded: number; total: number }>();
  let first: number | null = null;
  let last = Number.NEGATIVE_INFINITY;
  return (info: unknown): void => {
    const event = info as FileEvent;
    if (event.status !== "progress" || typeof event.file !== "string") return;
    if (typeof event.loaded !== "number" || typeof event.total !== "number") return;
    files.set(event.file, { loaded: event.loaded, total: event.total });
    const time = now();
    first ??= time;
    let loaded = 0;
    let total = 0;
    for (const file of files.values()) {
      loaded += file.loaded;
      total += file.total;
    }
    if (time - first < DOWNLOAD_AFTER_MS || loaded >= total) return;
    if (time - last < UPDATE_EVERY_MS) return;
    last = time;
    post({ kind: "download", loaded, total });
  };
};
