import { readObsidianIndex, type VaultBundle, type VaultIndexSnapshot } from "@semantra/core";
import { useSyncExternalStore } from "react";

import { embedRest, recall, type Embedded, type Recalled } from "./hostVaultMeaning";
import { createPassMarker } from "./passMarker";

import { useGraphStore } from "@/entities/brain/store";
import { subscribeGraphEvents } from "@/entities/brain/store/graphEventDispatcher";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { embedNotice } from "@/entities/query/lib/importedConnector/embedNotice";
import { clearMeaningPending, markMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { isSinkProducer } from "@/entities/query/model/queryProducerGuards";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importVaultBundle, replaceVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { forgetVectorCache } from "@/features/obsidian-connector/vaultDirectory";
import type { HostPort, HostVectorIndex } from "@/shared/host/hostPort";
import { similarMode } from "@/shared/host/similarAccess";

/**
 * The host's vault as a Dataset (plugin spec §8). The first snapshot is imported as a vault
 * Dataset, revealing no Panel (R30) and drawing nothing: the Scene opens empty, and the person asks
 * for the open note, a search, a drop or the whole vault (`VaultStartCard`). Every later snapshot re-reads that Dataset in place: same id, same Queries. Snapshots that
 * arrive while one is being read are folded into the newest.
 *
 * The Dataset's id outlives an unmount: the view closed and opened again re-reads the same Dataset.
 * So do reads in flight: every read of every sync goes through one module-level queue, so a sync
 * started after another stopped waits for the old read, and finds the Dataset it made.
 */
let vaultDatasetId: string | null = null;

/** The tail of every read, of every sync: one read at a time, across unmount and remount. */
let queue: Promise<void> = Promise.resolve();

export const hostVaultDatasetId = (): string | null => vaultDatasetId;

/** Resolves once the reads queued so far are done, and so what is left to embed is known. Never await it from inside a read. */
export const vaultReadSettled = (): Promise<void> => queue;

/**
 * The vault's Dataset id, only while that Dataset is imported AND in the Scene (a drop needs both: the
 * Dataset's rows, and the source to load them through). The id outlives a Dataset the person
 * removed (until the next import), so "the vault exists" is asked here, not of
 * {@link hostVaultDatasetId}. This is the one definition of present: commands and drops both use it.
 */
export const presentHostVaultDatasetId = (): string | null =>
  vaultDatasetId && getImportedDataset(vaultDatasetId) && useSceneDataSourceStore.getState().attachedSources.has(vaultDatasetId)
    ? vaultDatasetId
    : null;

const readyListeners = new Set<() => void>();

/**
 * Called when the vault's Dataset exists: at once if it already does, and again each time it is made
 * anew (the first import, or an import after the person removed it). "At once" is the next
 * microtask, never synchronously, so a caller's own setup after subscribing is done by then.
 * A listener that stopped (or a forgotten vault) before then is not called. Returns how to stop.
 */
export const onHostVaultReady = (listener: () => void): (() => void) => {
  const guarded = () => {
    if (readyListeners.has(guarded)) listener();
  };
  readyListeners.add(guarded);
  if (presentHostVaultDatasetId()) queueMicrotask(guarded);
  return () => readyListeners.delete(guarded);
};

/**
 * Re-renders a component when the vault's Dataset first exists. The id is set after the import has
 * put the Dataset's row on screen, so a row that reads {@link hostVaultDatasetId} while it renders
 * (the vault's row has no Remove, 093) would keep the Remove it was first drawn with.
 */
export const useHostVaultReady = (): void => {
  useSyncExternalStore(onHostVaultReady, hostVaultDatasetId);
};

/**
 * Meaning (ticket 022): the newest bundle read, the next one to embed, whether an embed pass runs,
 * whether the model failed to load since the view opened, and the notes the model choked on, by key
 * (`model|dtype|hash of the text`, so an edit to such a note is a new key and is tried again). A model
 * that would not load is not retried on every edit (a pass reads 27 MB and loads the model): the view
 * opening again tries it, and every skipped note, again.
 */
let latest: VaultBundle | null = null;
let wanted: { bundle: VaultBundle; known: Recalled; total: number; store: HostVectorIndex | null; rescan: () => void } | null = null;
let embedding = false;
let meaningFailed = false;
const unembeddable = new Set<string>();
/**
 * Another writer (the CLI) holds the vault's index marker, and a pass waits for it (ticket 031): the Similar notice says
 * how far it is, and the stat poll reads the file again as it saves and once the marker clears.
 */
let heldOff = false;
/** The old IndexedDB vectors go once per app session, the first time a host with the shared index syncs. */
let cacheForgotten = false;
/** Stops the pass in flight when the app leaves the host, so it starts no Worker after the view closed. */
let embedAbort: AbortController | null = null;
/**
 * The vault opens with nothing drawn, and its notes are not embedded until the person asks for
 * something: the Scene has nodes, or a meaning query (a sink, Similar) is on. Where the host has yet
 * to ask about Similar, nodes are not enough: only something that needs it starts a pass. Until then a pass is
 * kept in `wanted` and not started, so opening the view never loads the model. Once asked, it stays
 * asked for the app session. What the cache already knows is shown from the first read either way.
 */
let meaningAsked = false;

/**
 * Whether the vault has notes a pass has yet to take: one held back until asked for, or one queued behind
 * the running pass. A pass that is running, or waits for another writer, is said by `isMeaningPending`.
 */
export const isVaultMeaningUnfinished = (datasetId: string): boolean => datasetId === vaultDatasetId && wanted !== null;

const meaningQueryOn = (): boolean =>
  useNamedQueryStore.getState().queries.some(
    (query) => query.enabled !== false && (isSinkProducer(query.producer) || query.producer.kind === "noteGroups"),
  );

const meaningIsWanted = (): boolean => (similarMode() === "on" && useGraphStore.getState().brain.graph.order > 0) || meaningQueryOn();

/** Embed the vault's notes from now on: the pass held back for want of an ask starts, if there is one. */
export const askVaultMeaning = (): void => {
  meaningAsked = true;
  if (!wanted || meaningFailed) return;
  if (vaultDatasetId) markMeaningPending(vaultDatasetId);
  void embedInBackground();
};

const askMeaningIfWanted = (): void => {
  if (!meaningAsked && meaningIsWanted()) askVaultMeaning();
};

/** Tests only. */
export const forgetHostVault = (): void => {
  if (vaultDatasetId) clearMeaningPending(vaultDatasetId);
  vaultDatasetId = null;
  queue = Promise.resolve();
  readyListeners.clear();
  latest = null;
  wanted = null;
  meaningFailed = false;
  unembeddable.clear();
  heldOff = false;
  cacheForgotten = false;
  meaningAsked = false;
  embedAbort?.abort();
  embedAbort = null;
};

/**
 * The notes the vector cache lacks, embedded off the queue, one pass at a time, so the vault's
 * structure never waits for the model (a first download takes minutes). A pass that finishes after
 * a newer read is not shown: the newer read's own pass, mostly cache hits by then, is.
 * - A model that would not load (offline, a missing file) stops passes until the view opens again;
 *   Similar keeps what the cache had.
 * - A note the model chokes on (the model loaded, the note gave no vector) is skipped until its text
 *   changes or the view opens again; other notes keep embedding.
 * "Ready" is said for the whole vault: only when every one of its notes has a vector.
 * The pass is said on the screen (the owner's bug, 2026-10-27): its progress on the Similar notice, "ready"
 * when its meaning is published, and to the sinks that the vault's meaning is on its way
 * ({@link markMeaningPending}), so one with nothing else to score waits for it.
 */
const embedInBackground = async () => {
  if (embedding) return;
  embedding = true;
  const abort = new AbortController();
  embedAbort = abort;
  try {
    while (wanted) {
      const job = wanted;
      wanted = null;
      let result: Embedded | null = null;
      // "0 of M" at once: the model loads before the first note is read, which takes a while.
      embedNotice.reading(0, job.known.notes.length);
      // This pass can be stopped on its own, apart from the view's abort: its first claim may find the CLI's marker.
      const passAbort = new AbortController();
      const stopWithView = () => passAbort.abort();
      abort.signal.addEventListener("abort", stopWithView);
      let heldBack = false;
      // With the shared index, the pass keeps a marker, beaten from embedding work (ticket 031). The marker is made by the first
      // work, and the CLI may have begun since the read looked for its marker: any fresh marker means do not embed (026), so the
      // pass stops (`embedRest` still saves what it made) and the vault is read again, which holds off and says so on the notice.
      const store = job.store;
      const marker = store
        ? createPassMarker(store, Date.now, async () => {
            const others = await store.others().catch(() => null);
            if (!others || passAbort.signal.aborted) return;
            heldBack = true;
            passAbort.abort();
          })
        : null;
      const stopWork = marker ? embedNotice.onWork(() => marker.work()) : null;
      try {
        result = await embedRest(
          job.known,
          passAbort.signal,
          (done, total) => {
            marker?.progress(done, total);
            embedNotice.reading(done, total);
          },
          job.store ? { store: job.store, onActivity: () => marker?.work() } : {},
        );
      } catch (error) {
        if (abort.signal.aborted) break;
        if (!heldBack) {
          console.warn("Semantra: the vault's meaning could not be worked out.", error);
          embedNotice.readingFailed(error);
        }
      } finally {
        stopWork?.();
        await marker?.release();
        abort.signal.removeEventListener("abort", stopWithView);
      }
      if (abort.signal.aborted) break;
      if (heldBack) {
        // Not a failure and not a finished pass: what it made is saved, and the read puts the wait on the notice. A newer read's
        // pass is dropped with it; the read makes its own.
        wanted = null;
        job.rescan();
        break;
      }
      if (!result || !result.loaded) {
        meaningFailed = true;
        wanted = null;
        console.warn("Semantra: Similar is off for this vault until the Semantra view opens again: the model would not load.");
        // A pass that threw was worded with its own reason above, and that stays. A start that failed was
        // worded already; a Worker that stopped after the model loaded (an answer, not a throw) is worded here.
        if (result) embedNotice.readingFailed(new Error("the embedding model stopped or would not load"));
        break;
      }
      for (const key of result.unembedded) unembeddable.add(key);
      if (result.unembedded.length > 0) {
        const count = result.unembedded.length;
        console.warn(
          `Semantra: ${count} ${count === 1 ? "note" : "notes"} could not be embedded. Similar skips ${count === 1 ? "it" : "them"} until the text changes or the Semantra view opens again.`,
        );
      }
      if (result.made === 0 || wanted || latest !== job.bundle || !result.embedding) continue;
      const shown = { ...job.bundle, embedding: result.embedding };
      const notes = Object.keys(result.embedding.vectors).length;
      // Ready for the whole vault: every note has its vector, skipped ones included.
      const complete = notes >= job.total;
      // Notes with no vector (skipped, or after the Worker stopped) are said, not hidden behind "ready".
      const missing = Math.max(0, job.total - notes);
      queue = queue.then(async () => {
        if (abort.signal.aborted || latest !== job.bundle || !vaultDatasetId || !getImportedDataset(vaultDatasetId)) return;
        try {
          await replaceVaultBundle(vaultDatasetId, shown);
          if (complete) console.debug("Semantra: the vault's meaning is ready", { notes });
          embedNotice.vaultReady(missing);
        } catch (error) {
          console.error("Semantra could not add the vault's meaning.", error);
          embedNotice.readingFailed(error);
        }
      });
    }
  } finally {
    embedding = false;
    if (embedAbort === abort) embedAbort = null;
    // The view closed and opened again while this pass unwound: the new view's read is waiting.
    if (wanted && abort.signal.aborted) void embedInBackground();
    // Nothing more to read: after any publish still queued, the sinks stop waiting and the progress goes.
    else if (!wanted) {
      queue = queue.then(() => {
        if (embedding || wanted || heldOff) return;
        if (vaultDatasetId) clearMeaningPending(vaultDatasetId);
        embedNotice.readingStopped();
      });
    }
  }
};

/** The wait for another writer is over: the notice says ready (`ready`) or goes, and the sinks stop waiting. */
const endHeldOff = (ready: boolean) => {
  heldOff = false;
  if (vaultDatasetId) clearMeaningPending(vaultDatasetId);
  if (ready) embedNotice.vaultReady(0);
  else embedNotice.readingStopped();
};

/** `withMeaning`: the host keeps Similar's files, so the vault's notes are embedded (ticket 022). */
const read = async (
  snapshot: VaultIndexSnapshot,
  withMeaning: boolean,
  stopped: () => boolean,
  store: HostVectorIndex | null,
  rescan: () => void,
) => {
  const bundle = readObsidianIndex(snapshot);
  latest = bundle;
  const known = withMeaning && __SEMANTRA_MEANING__ ? await recall(bundle, snapshot.notes, store ?? undefined) : null;
  // What the cache already knows is shown with the structure, so a re-read never drops Similar.
  const shown = known?.embedding ? { ...bundle, embedding: known.embedding } : bundle;
  if (vaultDatasetId && getImportedDataset(vaultDatasetId)) await replaceVaultBundle(vaultDatasetId, shown);
  else {
    // In the Scene, drawn empty: the start card offers the open note, a search or the whole vault.
    vaultDatasetId = await importVaultBundle(shown, undefined, { reveal: false, load: false });
    for (const listener of [...readyListeners]) listener();
  }
  if (!known || meaningFailed || stopped()) return;
  // A no: nothing waits to be read. Turning Similar on in the host's settings reads the vault again.
  if (similarMode() === "off") {
    wanted = null;
    return;
  }
  // The notes the model already choked on stay out of the pass.
  const missing = known.missing.filter((key) => !unembeddable.has(key));
  if (missing.length === 0) {
    // A pass held back for an earlier read has nothing left to do.
    wanted = null;
    // The other writer finished and left nothing to embed: Similar is ready for the vault.
    if (heldOff) endHeldOff(true);
    return;
  }
  // Another writer is embedding this vault: wait for it instead of doubling the work (ticket 031). Asked only when a pass would start.
  const others = store && missing.length > 0 ? await store.others().catch(() => null) : null;
  if (others) {
    heldOff = true;
    embedNotice.elsewhere(others.writer, others.done, others.total);
    if (vaultDatasetId) markMeaningPending(vaultDatasetId);
    return;
  }
  const notes = known.notes.filter((note) => known.vectors.has(note.key) || !unembeddable.has(note.key));
  // Our own pass takes over the notice from the wait, if there was one.
  heldOff = false;
  wanted = { bundle, known: { ...known, notes, missing }, total: known.notes.length, store, rescan };
  // Nothing drawn and no meaning query: the pass waits for an ask (`askMeaningIfWanted`).
  if (similarMode() === "ask" ? !meaningQueryOn() : !meaningAsked && !meaningIsWanted()) return;
  meaningAsked = true;
  if (vaultDatasetId) markMeaningPending(vaultDatasetId);
  void embedInBackground();
};

export const startHostVaultSync = (host: HostPort): (() => void) => {
  const withMeaning = host.readAsset !== undefined;
  // The shared vector index file, when the host keeps one (ticket 031); otherwise the app's IndexedDB cache.
  const store = withMeaning ? (host.vectorIndex ?? null) : null;
  if (store && !cacheForgotten) {
    cacheForgotten = true;
    forgetVectorCache().catch((error) => console.warn("Semantra: the old vector cache could not be cleared.", error));
  }
  // The view opening again is the retry of a meaning pass that failed, and of the notes it skipped.
  meaningFailed = false;
  unembeddable.clear();
  let pending: VaultIndexSnapshot | null = null;
  let queued = false;
  let stopped = false;

  // At most one turn of this sync waits in the queue; it reads whatever is newest when it comes up.
  const schedule = () => {
    if (queued || stopped) return;
    queued = true;
    queue = queue.then(async () => {
      queued = false;
      const snapshot = pending;
      pending = null;
      if (!snapshot || stopped) return;
      try {
        await read(snapshot, withMeaning, () => stopped, store, () => take(host.vault.get()));
      } catch (error) {
        console.error("Semantra could not read the vault.", error);
      }
      if (pending) schedule();
    });
  };

  const take = (snapshot: VaultIndexSnapshot | null) => {
    if (!snapshot || stopped) return;
    pending = snapshot;
    schedule();
  };

  take(host.vault.get());
  const unsubscribe = host.vault.subscribe(take);
  // The first node drawn, or a meaning query turned on, starts the pass that was held back.
  const stopGraph = subscribeGraphEvents(useGraphStore.getState().brain, {
    directEvents: new Set(["nodeAdded"]),
    wantsStructural: false,
    getHandlers: () => ({ nodeAdded: () => !stopped && askMeaningIfWanted() }),
  });
  const stopQueries = useNamedQueryStore.subscribe(() => !stopped && askMeaningIfWanted());
  // Files the host just fetched (the person turned Similar on in its settings, ticket 037): the pass
  // that gave up for want of them is tried again now, not when the view next opens.
  const stopAssets = host.onAssetsReady?.(() => {
    meaningFailed = false;
    unembeddable.clear();
    take(host.vault.get());
  });
  // The index folder changed under us: the CLI saved, or its marker came or went. A change of the file, or the
  // marker appearing or clearing, reads the vault again, which shows the new vectors and starts (or holds off) a pass;
  // its progress alone only updates the notice. The host polls, and only while this sync listens.
  let sawOthers = false;
  const stopWatching = store?.watch((change) => {
    if (stopped) return;
    const others = change.others !== null;
    if (change.file || others !== (sawOthers || heldOff)) {
      sawOthers = others;
      take(host.vault.get());
    } else if (change.others && heldOff) {
      embedNotice.elsewhere(change.others.writer, change.others.done, change.others.total);
    }
  });
  return () => {
    stopped = true;
    pending = null;
    wanted = null;
    embedAbort?.abort();
    unsubscribe();
    stopGraph();
    stopQueries();
    stopAssets?.();
    stopWatching?.();
    // The wait ends with the view: no notice outlives it.
    if (heldOff) endHeldOff(false);
  };
};
