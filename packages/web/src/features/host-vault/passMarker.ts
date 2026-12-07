import { MARKER_BEAT_MS } from "@semantra/core";

import type { HostVectorIndex } from "@/shared/host/hostPort";

/**
 * The advisory marker an embed pass keeps in the vault's index folder (ticket 026, built in 031), so the CLI does not
 * start a second pass over the same notes. It beats from WORK, not from a timer: a hidden Obsidian window throttles
 * timers, so a timer would let the marker go stale in the middle of a long pass. Each embedded passage, each model
 * download step and each step of the public edition's file fetch calls {@link work}, and a beat goes out at most once
 * every five seconds.
 *
 * The marker is made by the FIRST work, not when the pass starts. In the public edition the pass starts before the
 * person has answered whether to download Similar, and a "no" must leave the vault without a `.semantra/` folder:
 * there is no work until a yes. Correctness never depends on the marker (entries only ever add), but 026 is plain that any
 * fresh marker means do not start an embed pass: two passes over one vault is about 3.1 GB of workers. So a first claim that
 * finds another writer's marker is reported to `onBusy`, which stops the pass (the CLI began between the vault read, which
 * looked for its marker, and the pass's first work). With no `onBusy`, or when it does not stop the pass, the pass goes on
 * and asks again at its next beat.
 */
export const createPassMarker = (store: HostVectorIndex, now: () => number = Date.now, onBusy?: () => void | Promise<void>) => {
  let held = false;
  let released = false;
  let inFlight = false;
  let lastBeat = Number.NEGATIVE_INFINITY;
  let progress = { done: 0, total: 0 };
  let tail: Promise<void> = Promise.resolve();

  const send = () => {
    inFlight = true;
    tail = tail.then(async () => {
      try {
        if (released) return;
        if (!held) {
          held = (await store.claim()).status === "claimed";
          if (!held && !released) await onBusy?.();
        }
        if (held && !released) await store.beat(progress.done, progress.total);
      } catch (error) {
        console.warn("Semantra: the vector index marker could not be kept.", error);
      } finally {
        inFlight = false;
      }
    });
  };

  return {
    /** How far the pass is: notes done of all notes. Sent with the next beat. */
    progress(done: number, total: number): void {
      progress = { done, total };
    },
    /** Embedding work went on. Beats if the last beat is five seconds old (the first work makes the marker). */
    work(): void {
      if (released || inFlight) return;
      const at = now();
      if (at - lastBeat < MARKER_BEAT_MS) return;
      lastBeat = at;
      send();
    },
    /** The pass ended, however it ended: removes the marker if this pass made it. */
    async release(): Promise<void> {
      released = true;
      await tail;
      if (!held) return;
      held = false;
      await store.release().catch(() => undefined);
    },
  };
};

export type PassMarker = ReturnType<typeof createPassMarker>;
