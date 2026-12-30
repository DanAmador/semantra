import { showNoteAndLinks } from "./hostCommands";
import { hostVaultDatasetId, onHostVaultReady, presentHostVaultDatasetId, vaultReadSettled } from "./hostVaultSync";
import { takeOpenedFromScene } from "./sceneOpenMemory";
import { latestVaultClaim } from "./vaultDrop";
import { followedNote } from "./vaultShown";

import { useGraphStore } from "@/entities/brain/store";
import { subscribeGraphEvents } from "@/entities/brain/store/graphEventDispatcher";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import type { HostPort } from "@/shared/host/hostPort";
import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";
import { createCoalescer } from "@/shared/lib/useCoalescedCallback";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";
import { useHostShownStore } from "@/shared/store/hostShownStore";

/** How long the open note stands before the pane swaps to it: a walk through the file list swaps once, at its end. */
export const FOLLOW_REST_MS = 150;

/**
 * The note open in the host's editor is highlighted (the `system:host-active-note` transient query),
 * hiding nothing (ticket 002). A note not in the Scene (not yet imported, or left out by a drop) is
 * simply not highlighted, and is picked up when it arrives. What else a change of the open note does
 * depends on what the pane shows:
 *
 * - One note and its links (`followedNote`): the pane swaps to the open note's, as Obsidian's local
 *   graph does, at the same depth, through the drop the command uses. Not while the person keeps the
 *   note (`pinned`), and not for a note opened from the Scene, where they are walking the graph. A note
 *   the vault's Dataset lacks yet leaves the view as it is and is swapped to when a read brings it.
 *   Each open note is answered once (`answered`, kept with the view), so neither a restart nor a view
 *   the person asked for beside another open note is swapped away. The camera is the swap's.
 * - Anything else: the camera eases to the note, once per change.
 *
 * The first open still shows the whole vault (owner's decision): the note open when the app starts,
 * or opened before the vault's Dataset came in, is highlighted, but the camera is left to the
 * vault's arrival frame. A change of the open note after the vault arrived moves the camera.
 *
 * The frame is one claimant of the shared frame slot (`claimFrameRequest`), like a result's or the
 * arrival's: the last claimant wins, so a query result or the vault's arrival replaces it, and an
 * explicit Fit cancels it. It never fights the person: it waits out a camera gesture already under
 * way and drops for good when one starts after it was asked for.
 *
 * Opening a note from the Scene's Explore menu or the Inspector comes back here as the open note:
 * that node is highlighted, but the camera stays where the person has it, since they are already
 * looking at the node. And a note that was framed is not framed again when a re-read of the vault
 * drops and re-adds its node: only a change of the open note moves the camera.
 */
export const startFollowActiveNote = (host: HostPort): (() => void) => {
  let cancelFrame: (() => void) | null = null;
  /** The open note, and whether the camera was eased to it already (null when it is not framed yet). */
  let lastPath: string | null = null;
  let framedPath: string | null = null;
  /** True for the first update only: the note open when the app mounts is the first open. */
  let mounting = true;
  /** The vault's Dataset has been in the Scene: from then on, a change of the open note is framed. */
  let vaultArrived = false;
  let stopped = false;
  /** The swap that waits for the open note to stand still, and what the vault was asked for by then. */
  let swap: { path: string; timer: TimerHandle; claim: number } | null = null;
  /** The swap under way: until it has drawn, the pane still shows the note before. */
  let drawing: { path: string; hops: 1 | 2 } | null = null;
  /** An open note the Dataset lacks, and what the vault was asked for by then: a view asked for since is not swapped away. */
  let missing: { path: string; claim: number } | null = null;

  const dropSwap = () => {
    if (swap) cancelScheduled(swap.timer);
    swap = null;
  };

  const answer = (path: string) => {
    missing = null;
    dropSwap();
    if (useHostShownStore.getState().answered !== path) useHostShownStore.setState({ answered: path });
  };

  /** The neighbourhood to swap for the open note's now, or null when the open note asks for none. */
  const swapOf = (path: string | null): { datasetId: string; path: string; hops: 1 | 2 } | null => {
    const datasetId = presentHostVaultDatasetId();
    const { answered, pinned, restoring } = useHostShownStore.getState();
    if (stopped || !datasetId || !isImportedDatasetId(datasetId) || restoring || path === null || path === answered) return null;
    const drawn = followedNote(useNamedQueryStore.getState().queries, datasetId);
    const shown = drawn && (drawing ?? drawn);
    const asked = missing?.path === path && missing.claim !== latestVaultClaim(datasetId);
    if (!shown || pinned || asked || shown.path === path) {
      answer(path);
      return null;
    }
    if (!getImportedDataset(datasetId)?.index.nodes.has(importedSceneId(datasetId, path))) {
      missing = { path, claim: latestVaultClaim(datasetId) };
      return null;
    }
    return { datasetId, path, hops: shown.hops };
  };

  const follow = (path: string | null) => {
    if (swap && swap.path !== path) dropSwap();
    const asked = swapOf(path);
    if (!asked || path === null || swap) return;
    const claim = latestVaultClaim(asked.datasetId);
    const timer = schedule(() => {
      // A read under way runs the shown Queries again: a swap in the middle of it would draw both notes.
      void vaultReadSettled().then(() => {
        if (swap?.timer !== timer) return;
        const next = swapOf(path);
        dropSwap();
        if (!next) return;
        answer(next.path);
        // The person asked for something else while this waited: that stands.
        if (latestVaultClaim(next.datasetId) !== claim) return;
        cancelFrame?.();
        const own = (drawing = { path: next.path, hops: next.hops });
        return showNoteAndLinks(next.datasetId, next.path, next.hops, { automatic: true }).finally(() => {
          if (drawing === own) drawing = null;
        });
      }).catch((error: unknown) => console.error("Semantra: following the open note failed.", error));
    }, FOLLOW_REST_MS);
    swap = { path, timer, claim };
  };

  const update = () => {
    const path = host.activeNote.get();
    const datasetId = hostVaultDatasetId();
    const sceneId = path && datasetId && isImportedDatasetId(datasetId) ? importedSceneId(datasetId, path) : null;
    const present = sceneId && useGraphStore.getState().brain.graph.hasNode(sceneId) ? sceneId : null;
    if (!vaultArrived && presentHostVaultDatasetId()) vaultArrived = true;
    if (path !== lastPath) {
      lastPath = path;
      framedPath = null;
      if (path !== null) {
        const fromScene = takeOpenedFromScene(path);
        // The arrival frames the whole vault: a note open at mount, or opened before the vault came
        // in, is left to it. The first note opened after the vault arrived is framed (F9).
        if (fromScene || mounting || !vaultArrived) framedPath = path;
        if (fromScene) {
          answer(path);
          cancelFrame?.();
        }
      }
    }
    mounting = false;
    if (present !== useHostActiveNoteStore.getState().sceneId) useHostActiveNoteStore.setState({ sceneId: present });
    follow(path);
    // One note and its links stands still or is swapped whole: the camera never leaves for one dot of it.
    if (datasetId && followedNote(useNamedQueryStore.getState().queries, datasetId)) framedPath = path;
    if (!present || !path || path === framedPath) return;
    framedPath = path;
    cancelFrame?.();
    cancelFrame = claimFrameRequest([present]);
  };

  const coalescer = createCoalescer(() => update);
  update();
  const unsubscribe = [
    host.activeNote.subscribe(update),
    // The pin let go, or the last view came back: the open note may be news.
    useHostShownStore.subscribe(update),
    onHostVaultReady(update),
    // A read may bring the open note the Dataset lacked.
    useImportedDatasetStore.subscribe(update),
    host.onRename?.((from, to) => {
      if (useHostShownStore.getState().answered === from) useHostShownStore.setState({ answered: to });
      // The same note under another name is no change of the open note.
      if (lastPath === from) lastPath = framedPath = to;
    }),
  ];
  // The note may arrive after it was opened (the first import, or back after a drop). Graph events
  // come one per row, so a burst is one update per frame.
  const unsubscribeGraph = subscribeGraphEvents(useGraphStore.getState().brain, {
    directEvents: new Set(["nodeAdded", "nodeDropped"]),
    wantsStructural: false,
    getHandlers: () => ({ nodeAdded: coalescer.schedule, nodeDropped: coalescer.schedule }),
  });
  return () => {
    stopped = true;
    for (const stop of unsubscribe) stop?.();
    unsubscribeGraph();
    coalescer.cancel();
    dropSwap();
    cancelFrame?.();
    useHostActiveNoteStore.setState({ sceneId: null });
  };
};
