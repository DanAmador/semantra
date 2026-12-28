import { toast } from "sonner";

import type { EmbedProgress } from "./embedProgress";
import { isSimilarDeclined } from "./hostEmbed";

import { similarMode } from "@/shared/host/similarAccess";

/**
 * What a person sees while Similar starts (the owner's bug, 2026-10-27: it failed with nothing on
 * the screen). One notice, one id, changed in place: starting, the model downloading with its size
 * and a percent, ready, or the worded reason it failed. It is for the first start of a session only:
 * once any task has answered, the model is loaded and nothing more is shown. The console gets a line
 * for every stage as well, `Semantra: Similar ...`, which is where "Details" points.
 *
 * Nothing here is given a note's text: the stages carry the model, sizes and times only.
 */

const ID = "semantra-similar";
/** A message that something waits for Similar (`noteGroupsDoor.ts`): a no takes it away too. */
export const SIMILAR_WAITS_ID = "semantra-similar-waits";
const COPY = {
  starting: "Similar is starting.",
  ready: "Similar is ready.",
  reading: (done: number, total: number) => `Similar is reading your notes · ${done} of ${total}`,
  readingFailed: (reason: string) => `Similar stopped reading your notes: ${reason}. Details in the developer console.`,
  partial: (missing: number) =>
    `Similar is ready, but ${missing} ${missing === 1 ? "note" : "notes"} could not be read. Details in the developer console.`,
  details: "Details in the developer console.",
  // Another writer holds the vault's index marker (ticket 031): the CLI, normally.
  elsewhereCli: (done: number, total: number) => (total > 0 ? `Indexing from the command line, ${done} of ${total}` : "Indexing from the command line"),
  elsewhereOther: (done: number, total: number) =>
    total > 0 ? `Another Semantra window is indexing this vault, ${done} of ${total}` : "Another Semantra window is indexing this vault",
  downloading: (megabytes: number, percent: number) =>
    `Similar is downloading its model, about ${megabytes} MB, the first time only · ${percent}%`,
  // The public edition fetches Similar's own files before the model (ticket 037).
  fetching: (megabytes: number, percent: number) =>
    `Similar is downloading its runtime, about ${megabytes} MB, the first time only · ${percent}%`,
} as const;
/** How long "ready" stays: it only says the wait is over. */
const READY_MS = 4000;

type Phase = "idle" | "starting" | "ok" | "failed" | "declined";
type ToastApi = Pick<typeof toast, "loading" | "success" | "error" | "dismiss">;

const sentence = (message: string): string => (/[.!?]$/.test(message) ? message : `${message}.`);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const megabytes = (bytes: number): number => Math.max(1, Math.round(bytes / 1_000_000));

/** A notice is a courtesy: a toast that cannot be shown (no Toaster, no document) never fails an embed. */
const safely = (toasts: ToastApi): ToastApi => ({
  loading: (...args) => {
    try {
      return toasts.loading(...args);
    } catch {
      return "";
    }
  },
  success: (...args) => {
    try {
      return toasts.success(...args);
    } catch {
      return "";
    }
  },
  error: (...args) => {
    try {
      return toasts.error(...args);
    } catch {
      return "";
    }
  },
  dismiss: (...args) => {
    try {
      return toasts.dismiss(...args);
    } catch {
      return "";
    }
  },
});

export const createEmbedNotice = (shown: ToastApi = toast) => {
  const toasts = safely(shown);
  let phase: Phase = "idle";
  let downloaded = false;
  let said = false;
  let percent = 0;
  let largest = 0;
  let fetchedPercent = -1;
  let lastFailure = "";
  // A pass over the vault's notes is on, and its progress is what the notice shows.
  let reading = false;
  // The whole percent last shown: a pass over thousands of cached notes is not thousands of toast writes.
  let shownPercent = -1;
  // Work that is going on, heard by whoever keeps a marker for the vault's index (ticket 031).
  const workListeners = new Set<() => void>();
  const worked = () => {
    for (const listener of [...workListeners]) listener();
  };

  /** The person said no to Similar: nothing is shown, and nothing that follows is worded as a failure. */
  const decline = () => {
    phase = "declined";
    reading = false;
    shownPercent = -1;
    toasts.dismiss(SIMILAR_WAITS_ID);
    toasts.dismiss(ID);
  };

  const fail = (error: unknown) => {
    if (isSimilarDeclined(error)) return decline();
    phase = "failed";
    reading = false;
    shownPercent = -1;
    lastFailure = messageOf(error);
    console.warn("Semantra: Similar could not start.", error);
    toasts.error(`${sentence(lastFailure)} ${COPY.details}`, { id: ID, duration: Infinity, closeButton: true });
  };

  return {
    /** A task is about to run: the first of a start (or of a try after a failure) shows "starting". */
    begin(): void {
      if (phase === "starting" || phase === "ok") return;
      phase = "starting";
      downloaded = false;
      said = false;
      percent = 0;
      largest = 0;
      fetchedPercent = -1;
      // Not before the person has said yes: the question, or the answer "no", is all there is to see.
      if (similarMode() === "on") toasts.loading(COPY.starting, { id: ID });
    },
    /**
     * The host is fetching Similar's own files (the public edition, ticket 037): its size and a whole
     * percent, while the start is on. Each whole percent once, so a fast link is not thousands of writes.
     */
    fetching(loaded: number, total: number): void {
      worked();
      if (phase !== "starting" || total <= 0) return;
      const whole = Math.max(0, Math.min(99, Math.floor((loaded / total) * 100)));
      if (whole <= fetchedPercent) return;
      fetchedPercent = whole;
      downloaded = true;
      toasts.loading(COPY.fetching(megabytes(total), whole), { id: ID });
    },
    /** What the Worker said of the model load: logged, and shown while the start is on. */
    progress(progress: EmbedProgress): void {
      worked();
      if (progress.kind === "loading") {
        console.debug(`Semantra: Similar model load started (${progress.model}, ${progress.dtype}).`);
      } else if (progress.kind === "ready") {
        console.debug(`Semantra: Similar model ready in ${progress.ms} ms.`);
      } else {
        largest = Math.max(largest, progress.total);
        if (!said) {
          said = true;
          console.debug(`Semantra: Similar is downloading its model (about ${megabytes(largest)} MB).`);
        }
        if (phase !== "starting") return;
        downloaded = true;
        percent = Math.max(percent, Math.min(99, Math.floor((progress.loaded / progress.total) * 100)));
        toasts.loading(COPY.downloading(megabytes(largest), percent), { id: ID });
      }
    },
    /** A task answered: the model is loaded. "Ready" only when this start had to download it. */
    succeeded(): void {
      if (phase !== "starting") return;
      phase = "ok";
      if (downloaded) toasts.success(COPY.ready, { id: ID, duration: READY_MS });
      else toasts.dismiss(ID);
    },
    /** A task failed while the start was on: said once per start, however many tasks waited on it. */
    failed(error: unknown): void {
      if (phase === "starting") fail(error);
    },
    /** Similar could not be set up at all, before any task ran: said once per reason. */
    unavailable(error: unknown): void {
      if (phase === "ok" || (phase === "failed" && lastFailure === messageOf(error))) return;
      fail(error);
    },
    /**
     * The vault's embed pass has read `done` of `total` notes (the owner's bug, 2026-10-27: the pass had
     * no word on the screen). Said on this notice, and never after a failure it has worded.
     */
    reading(done: number, total: number): void {
      if (phase === "failed" || phase === "declined" || similarMode() !== "on") return;
      const whole = total > 0 ? Math.floor((done / total) * 100) : 0;
      // The first of a pass ("0 of M") and its end are always shown; between them, each whole percent.
      if (reading && whole === shownPercent && done !== 0 && done < total) return;
      reading = true;
      shownPercent = whole;
      toasts.loading(COPY.reading(done, total), { id: ID });
    },
    /**
     * The vault's meaning is published: the pass shown by {@link reading} is over. `missing` notes with
     * no vector (skipped, or lost with the Worker) say so, instead of a "ready" that is not the whole vault's.
     */
    vaultReady(missing = 0): void {
      if (!reading) return;
      reading = false;
      shownPercent = -1;
      if (missing > 0) {
        console.warn(`Semantra: Similar is ready for the vault, but ${missing} of its notes have no vector.`);
        toasts.success(COPY.partial(missing), { id: ID, duration: READY_MS * 2 });
        return;
      }
      toasts.success(COPY.ready, { id: ID, duration: READY_MS });
    },
    /** The pass ended with nothing to publish: its progress goes. */
    readingStopped(): void {
      if (!reading) return;
      reading = false;
      shownPercent = -1;
      toasts.dismiss(ID);
    },
    /**
     * A pass over the vault's notes failed, whatever phase the model's start is in (the model loaded, so
     * the start's own failure notice does not apply): worded, and kept until dismissed. A model that
     * would not load was worded by the start already, and is not said twice.
     */
    readingFailed(reason: unknown): void {
      if (phase === "failed" || phase === "declined") return;
      reading = false;
      shownPercent = -1;
      const message = messageOf(reason).replace(/[.!?\s]+$/, "");
      console.warn("Semantra: Similar stopped reading the vault's notes.", reason);
      toasts.error(COPY.readingFailed(message), { id: ID, duration: Infinity, closeButton: true });
    },
    /**
     * Another writer is embedding this vault (its marker is fresh, ticket 031), `done` of `total` texts in: this pass
     * waits for it, and says so. Ended by {@link vaultReady} or {@link readingStopped}, like a pass of our own.
     */
    elsewhere(who: string, done: number, total: number): void {
      if (phase === "failed" || phase === "declined") return;
      reading = true;
      shownPercent = -1;
      toasts.loading(who.startsWith("cli") ? COPY.elsewhereCli(done, total) : COPY.elsewhereOther(done, total), { id: ID });
    },
    /**
     * Embedding work went on: a passage embedded, a download step of the model or of the public edition's files. A host
     * beats its marker from it, so a hidden window that throttles timers still looks alive. Returns how to stop listening.
     */
    onWork(listener: () => void): () => void {
      workListeners.add(listener);
      return () => workListeners.delete(listener);
    },
    /** The host stopped Similar (the view closed): no notice outlives it, and none is made for it. */
    reset(): void {
      if (phase === "idle" && !reading) return;
      phase = "idle";
      reading = false;
      shownPercent = -1;
      toasts.dismiss(ID);
    },
  };
};

export type EmbedNotice = ReturnType<typeof createEmbedNotice>;

/** The app's one notice for Similar. */
export const embedNotice: EmbedNotice = createEmbedNotice();

/** A task that tells `notice` when it starts and how it ended, and answers as it did. */
export const noticed =
  <A extends unknown[], T>(run: (...args: A) => Promise<T>, notice: Pick<EmbedNotice, "begin" | "succeeded" | "failed"> = embedNotice) =>
  (...args: A): Promise<T> => {
    notice.begin();
    const answer = run(...args);
    answer.then(
      () => notice.succeeded(),
      (error: unknown) => notice.failed(error),
    );
    return answer;
  };

/** A runner whose `run` is `noticed`. */
export const noticedRunner = <R extends { run: unknown }>(runner: R, notice: EmbedNotice = embedNotice): R => {
  const run = runner.run as (...args: unknown[]) => Promise<unknown>;
  return { ...runner, run: noticed(run, notice) } as R;
};
