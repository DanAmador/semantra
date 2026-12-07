import { toast } from "sonner";

import { useSavedSceneOfferStore } from "./savedSceneOffer";

import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";
import { isStaticMode } from "@/shared/config/staticMode";
import { isEmbedded } from "@/shared/host/currentHost";
import { triggerFileDownload } from "@/shared/lib/dom";

export const STATIC_WORKSPACE_KEY = "semantra.static.workspace.v1";
/**
 * Where a doc that no longer hydrates is parked instead of being deleted, so a returning
 * visitor whose autosave broke can still get their data back as a download.
 */
export const STATIC_WORKSPACE_QUARANTINE_KEY = "semantra.static.workspace.quarantine";
/**
 * Crash-loop sentinel: set before a stored doc is hydrated, cleared once the app commits a
 * healthy render ({@link markStaticWorkspaceHealthy}). Still set on the NEXT boot means the
 * previous boot crashed before rendering, so the doc is quarantined instead of re-hydrated.
 */
export const STATIC_WORKSPACE_BOOT_SENTINEL_KEY = "semantra.static.workspace.booting";
const SAVE_INTERVAL_MS = 5_000;

/** A doc "has content" when it carries at least one serializable query. */
const docHasQueries = (doc: unknown): boolean =>
  typeof doc === "object" &&
  doc !== null &&
  Array.isArray((doc as { namedQueries?: unknown }).namedQueries) &&
  ((doc as { namedQueries: unknown[] }).namedQueries.length > 0);

const docHasSources = (doc: unknown): boolean =>
  typeof doc === "object" &&
  doc !== null &&
  Array.isArray((doc as { sources?: unknown }).sources) &&
  ((doc as { sources: unknown[] }).sources.length > 0);

const rawHasQueries = (raw: string | null): boolean => {
  if (!raw) return false;
  try {
    return docHasQueries(JSON.parse(raw));
  } catch {
    return false;
  }
};

export const saveStaticWorkspaceNow = (): void => {
  try {
    const doc = serializeWorkspace();
    // The global autosave interval keeps ticking after the scene's query state is torn
    // down, so a doc with attached sources but zero queries is the wipe signature; never
    // clobber a stored doc that still has queries with it (an explicit closeSession
    // teardown also clears attached sources, so it still passes this guard).
    if (
      !docHasQueries(doc) &&
      docHasSources(doc) &&
      rawHasQueries(localStorage.getItem(STATIC_WORKSPACE_KEY))
    ) {
      return;
    }
    localStorage.setItem(STATIC_WORKSPACE_KEY, JSON.stringify(doc));
  } catch {
    // Quota/serialization failures must never break the app; the demo just
    // loses persistence for this change.
  }
};

/**
 * Offer the quarantined raw doc as a JSON download. Best-effort: a Blob/URL
 * failure must never resurface as a boot error, so it's swallowed.
 */
const downloadQuarantinedDoc = (raw: string): void => {
  try {
    triggerFileDownload(
      new Blob([raw], { type: "application/json" }),
      "semantra-workspace-recovered.json",
    );
  } catch {
    // Download is a courtesy; the raw doc still lives under the quarantine key.
  }
};

/**
 * Parks the live doc under the quarantine key, clears the live + sentinel keys, and
 * surfaces one non-blocking notice offering the raw doc back as a download. No alert,
 * no modal: boot and recovery must never block.
 */
const quarantineStaticWorkspace = (raw: string): void => {
  try {
    // "Latest wins" is only safe when the newcomer is at least as rich as the parked
    // doc, so keep the query-bearing copy when the incoming doc has none.
    const incomingHasQueries = rawHasQueries(raw);
    const existingHasQueries = rawHasQueries(
      localStorage.getItem(STATIC_WORKSPACE_QUARANTINE_KEY),
    );
    if (incomingHasQueries || !existingHasQueries) {
      localStorage.setItem(STATIC_WORKSPACE_QUARANTINE_KEY, raw);
    }
  } catch {
    // If even parking fails (quota), we still clear the poisoned live key below
    // so the app can boot — losing persistence beats an unrecoverable brick.
  }
  localStorage.removeItem(STATIC_WORKSPACE_KEY);
  localStorage.removeItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY);
  toast("Your saved workspace couldn't be loaded, so the Scene starts fresh.", {
    action: {
      label: "Download",
      onClick: () => downloadQuarantinedDoc(raw),
    },
  });
};

/**
 * Clear the crash-loop sentinel. Called once the scene has rendered a healthy
 * frame, marking this boot as survivable so the restored doc is trusted again.
 */
export const markStaticWorkspaceHealthy = (): void => {
  if (!isStaticMode) return;
  try {
    localStorage.removeItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY);
  } catch {
    // A storage read/write failure here just means we can't clear the sentinel;
    // worst case the next boot conservatively quarantines a fine doc, which is
    // recoverable via the Download action.
  }
};

/**
 * Escape hatch for the error boundary: quarantine whatever is stored and hard-
 * reload into a fresh scene. This is the "on error, start fresh" path a user
 * hits when a poisoned scene has already crashed the render.
 */
export const resetStaticWorkspaceAndReload = (): void => {
  // Inside another app the window is the host's (Obsidian): reloading it restarts every plugin (F2).
  if (isEmbedded()) return;
  const raw = localStorage.getItem(STATIC_WORKSPACE_KEY);
  if (raw) {
    quarantineStaticWorkspace(raw);
  } else {
    localStorage.removeItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY);
  }
  window.location.reload();
};

/** The Scene boundary's "Start fresh": the static demo's reset in a tab, none when embedded (F2). */
export const sceneStartFresh = (): (() => void) | undefined =>
  isStaticMode && !isEmbedded() ? resetStaticWorkspaceAndReload : undefined;

export const restoreStaticWorkspace = async (): Promise<void> => {
  const raw = localStorage.getItem(STATIC_WORKSPACE_KEY);
  if (!raw) return;

  // Crash-loop guard: a leftover sentinel means the previous boot hydrated this
  // valid-but-poisoned doc and never reached a healthy render.
  if (localStorage.getItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY)) {
    quarantineStaticWorkspace(raw);
    return;
  }

  // Arm the sentinel BEFORE hydrating so a render-time crash (which happens
  // after this resolves) leaves evidence for the next boot. Cleared by
  // markStaticWorkspaceHealthy() once the scene paints.
  try {
    localStorage.setItem(STATIC_WORKSPACE_BOOT_SENTINEL_KEY, "1");
  } catch {
    // Non-fatal — we just lose crash-loop protection for this boot.
  }

  try {
    await hydrateWorkspace(JSON.parse(raw));
  } catch {
    // A doc that no longer hydrates is worse than a fresh start, but deleting it loses
    // the returning visitor's work silently, so quarantine it instead.
    quarantineStaticWorkspace(raw);
  }
};

/**
 * Snapshot the previous session's saved scene for the opt-in "Continue where you left
 * off" offer (#61). Must run at boot, before the autosave interval can overwrite it.
 */
export const captureSavedSceneAtBoot = (): void => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STATIC_WORKSPACE_KEY);
  } catch {
    // Storage unavailable: nothing to offer.
  }
  useSavedSceneOfferStore.getState().offer(raw);
};

/** The share route. Only a boot into this path may hydrate the stored doc. */
const SHARE_ROUTE_PATTERN = /\/shared\/[^/]+/;

/**
 * Does this boot come from a share link?
 *
 * `initStaticWorkspacePersistence` runs before React mounts, so there is no router
 * yet and the URL is the only signal available.
 */
export const bootedFromShareLink = (pathname: string): boolean =>
  SHARE_ROUTE_PATTERN.test(pathname);

/**
 * Static demo only: at boot, hydrate the stored doc ONLY when the visitor arrived
 * through a share link, and otherwise keep it for the "Continue where you left off"
 * offer. The autosave starts later, with the Scene ({@link startStaticWorkspaceAutosave}).
 *
 * The base `/scene` route deliberately does NOT restore. Hydrating a stored doc over
 * the demo bootstrap polluted it: a returning visitor got the previous session's
 * queries, sequences and stale path results layered onto the scene the bootstrap had
 * just attached, which is why a plain reload could surface half-loaded paths and an
 * accumulating timeline. The base scene is now always the clean demo.
 */
export const initStaticWorkspacePersistence = async (): Promise<void> => {
  if (!isStaticMode) return;
  if (bootedFromShareLink(window.location.pathname)) {
    await restoreStaticWorkspace();
  } else {
    captureSavedSceneAtBoot();
  }
};

let autosaveStarted = false;

/**
 * Static demo only: keep a coarse interval + pagehide snapshot of the Workspace, once
 * a Scene has opened (`AppShell` calls it on mount; later calls do nothing). Interval
 * (not store subscriptions) is deliberate: serializeWorkspace() walks several stores
 * and 5 s staleness is acceptable for a demo.
 *
 * Not from boot (#178): a page opened on its own, such as Settings, has no Scene, and
 * its empty Workspace (no Datasets, no queries) would overwrite the visitor's saved one.
 *
 * Never when embedded (plugin spec R7): the browser storage there is shared by every vault of an
 * Obsidian install, and the interval would keep serializing after the app unmounts. The host is
 * set before the app mounts, so `AppShell`'s call already sees it.
 */
export const startStaticWorkspaceAutosave = (): void => {
  if (!isStaticMode || isEmbedded() || autosaveStarted) return;
  autosaveStarted = true;
  setInterval(saveStaticWorkspaceNow, SAVE_INTERVAL_MS);
  window.addEventListener("pagehide", saveStaticWorkspaceNow);
};
