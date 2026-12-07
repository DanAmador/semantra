import { hostVaultDatasetId, presentHostVaultDatasetId } from "./hostVaultSync";
import { takeOpenedFromScene } from "./sceneOpenMemory";

import { useGraphStore } from "@/entities/brain/store";
import { subscribeGraphEvents } from "@/entities/brain/store/graphEventDispatcher";
import { importedSceneId, isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import type { HostPort } from "@/shared/host/hostPort";
import { createCoalescer } from "@/shared/lib/useCoalescedCallback";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";

/**
 * The note open in the host's editor is highlighted (the `system:host-active-note` transient query)
 * and the camera eases to it, once per change, hiding nothing (ticket 002). A note not in the Scene
 * (not yet imported, or left out by a drop) is simply not highlighted, and is picked up when it
 * arrives.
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

  const update = () => {
    const path = host.activeNote.get();
    const datasetId = hostVaultDatasetId();
    const sceneId = path && datasetId && isImportedDatasetId(datasetId) ? importedSceneId(datasetId, path) : null;
    const present = sceneId && useGraphStore.getState().brain.graph.hasNode(sceneId) ? sceneId : null;
    if (!vaultArrived && presentHostVaultDatasetId()) vaultArrived = true;
    if (path !== lastPath) {
      lastPath = path;
      framedPath = null;
      // The arrival frames the whole vault: a note open at mount, or opened before the vault came
      // in, is left to it. The first note opened after the vault arrived is framed (F9).
      if (path !== null && (mounting || !vaultArrived)) framedPath = path;
    }
    mounting = false;
    if (present !== useHostActiveNoteStore.getState().sceneId) useHostActiveNoteStore.setState({ sceneId: present });
    if (!present || !path || path === framedPath) return;
    framedPath = path;
    const fromScene = takeOpenedFromScene(path);
    cancelFrame?.();
    cancelFrame = fromScene ? null : claimFrameRequest([present]);
  };

  const coalescer = createCoalescer(() => update);
  update();
  const unsubscribe = host.activeNote.subscribe(update);
  // The note may arrive after it was opened (the first import, or back after a drop). Graph events
  // come one per row, so a burst is one update per frame.
  const unsubscribeGraph = subscribeGraphEvents(useGraphStore.getState().brain, {
    directEvents: new Set(["nodeAdded", "nodeDropped"]),
    wantsStructural: false,
    getHandlers: () => ({ nodeAdded: coalescer.schedule, nodeDropped: coalescer.schedule }),
  });
  return () => {
    unsubscribe();
    unsubscribeGraph();
    coalescer.cancel();
    cancelFrame?.();
    useHostActiveNoteStore.setState({ sceneId: null });
  };
};
