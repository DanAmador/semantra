import type { HostGlue } from "./hostGlue";
import { onHostVaultReady, presentHostVaultDatasetId } from "./hostVaultSync";
import { noteName, showOnlyVaultItems } from "./vaultDrop";
import { showWholeVault } from "./wholeVault";

import { importedSceneId, isImportedDatasetId, parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { HostPort } from "@/shared/host/hostPort";
import { useHostShownStore } from "@/shared/store/hostShownStore";

/**
 * What the plugin's pane shows (ticket 318), read off the vault's enabled remote queries, so no
 * second record of it can drift: the whole vault, the notes and folders asked for (a drop, a Local
 * view, a search pick), or `part` for anything else drawn. Null when nothing of the vault is asked for.
 */
export type VaultShown =
  | { kind: "whole" }
  | { kind: "items"; roots: { path: string; label: string }[]; hops: 1 | 2 }
  | { kind: "part" };

export const vaultShown = (queries: readonly NamedQuery[], datasetId: string): VaultShown | null => {
  const roots = new Map<string, string>();
  let hops: 1 | 2 = 1;
  let part = false;
  for (const query of queries) {
    if (query.enabled === false || query.producer.kind !== "remote") continue;
    const { plan } = query.producer;
    if (plan.sourceId !== datasetId) continue;
    const { operation } = plan;
    if (operation.kind === "load") {
      if (!operation.within) return { kind: "whole" };
      for (const path of operation.within.roots) roots.set(path, noteName(path));
      if (operation.within.hops === 2) hops = 2;
    } else if (operation.kind === "lookup") {
      const path = parseImportedSceneId(operation.entity.id)?.rawId ?? operation.entity.id;
      roots.set(path, /\.md$/i.test(path) ? noteName(path) : operation.entity.label);
    } else part = true;
  }
  if (roots.size > 0) return { kind: "items", roots: [...roots].map(([path, label]) => ({ path, label })), hops };
  return part ? { kind: "part" } : null;
};

const isFile = (path: string): boolean => /\.(md|canvas)$/i.test(path);

/** The line the pane says it with; null for the whole vault, which needs no words and no way back. */
export const shownLine = (shown: VaultShown | null, folderPaths: (path: string) => boolean): string | null => {
  if (!shown || shown.kind === "whole") return null;
  if (shown.kind === "part") return "Part of your vault";
  const { roots } = shown;
  if (roots.length === 1) {
    const { path, label } = roots[0]!;
    return !isFile(path) && folderPaths(path) ? `The ${label} folder` : `${label} and its links`;
  }
  const folders = roots.filter(({ path }) => !isFile(path) && folderPaths(path)).length;
  const others = roots.length - folders;
  const notes = `${others} ${others === 1 ? "note" : "notes"}`;
  const foldersSaid = `${folders} ${folders === 1 ? "folder" : "folders"}`;
  if (folders === 0) return `${notes} and their links`;
  return others === 0 ? foldersSaid : `${notes} and ${foldersSaid}`;
};

/** Whether a vault path is a folder of the host's vault: some note lies under it. */
export const isVaultFolder = (host: HostPort) => (path: string): boolean =>
  host.vault.get()?.notes.some((note) => note.path.startsWith(`${path}/`)) ?? false;

/** What is kept across a reload, by vault path (a Dataset's id does not outlive the window). */
export type RememberedView = { kind: "whole" } | { kind: "items"; notes: string[]; folders: string[]; hops: 1 | 2 };

export const toRemembered = (shown: VaultShown | null, isFolder: (path: string) => boolean): RememberedView | null => {
  if (!shown || shown.kind === "part") return null;
  if (shown.kind === "whole") return { kind: "whole" };
  const paths = shown.roots.map((root) => root.path);
  const notes = paths.filter(isFile);
  // A tag or a bookmark group is neither: it is not kept.
  const folders = paths.filter((path) => !isFile(path) && isFolder(path));
  return notes.length + folders.length === 0 ? null : { kind: "items", notes, folders, hops: shown.hops };
};

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

/** What the host kept, checked: it is a file another build may have written. */
export const readRemembered = (value: unknown): RememberedView | null => {
  if (typeof value !== "object" || value === null) return null;
  const view = value as Record<string, unknown>;
  if (view.kind === "whole") return { kind: "whole" };
  if (view.kind !== "items" || !isStrings(view.notes) || !isStrings(view.folders)) return null;
  return { kind: "items", notes: view.notes, folders: view.folders, hops: view.hops === 2 ? 2 : 1 };
};

/** A command (Show in Semantra on a closed pane, say) says what to see: the remembered view stays away. */
let cancelled = false;
export const cancelShownRestore = (): void => {
  cancelled = true;
};

const restore = async (host: HostPort, datasetId: string, view: RememberedView): Promise<void> => {
  if (view.kind === "whole") return showWholeVault();
  // A note or folder deleted or renamed since is left out; with none left, the start card stands.
  const notePaths = new Set(host.vault.get()?.notes.map((note) => note.path));
  const notes = view.notes.filter((path) => !/\.md$/i.test(path) || notePaths.has(path));
  const folders = view.folders.filter(isVaultFolder(host));
  if (notes.length + folders.length === 0) return;
  await showOnlyVaultItems(datasetId, { notes, folders }, { hops: view.hops });
};

/**
 * A reopened and a reloaded pane show the same (ticket 318): what was shown last, else the start
 * card. A reopen in the same session still has its queries, which the Scene's own restore draws; a
 * reload has none, so the view the host kept is asked for again. Also keeps the names of what was
 * asked for on the canvas.
 */
export const startShownMemory: HostGlue = (host) => {
  cancelled = false;
  let stopped = false;
  let stopQueries: (() => void) | null = null;
  let kept: string | null = null;

  const name = (): VaultShown | null => {
    const datasetId = presentHostVaultDatasetId();
    const shown = datasetId ? vaultShown(useNamedQueryStore.getState().queries, datasetId) : null;
    const nodeIds = datasetId && isImportedDatasetId(datasetId) && shown?.kind === "items" ? shown.roots.map((root) => importedSceneId(datasetId, root.path)) : [];
    if (nodeIds.join("\n") !== useHostShownStore.getState().nodeIds.join("\n")) useHostShownStore.setState({ nodeIds });
    return shown;
  };
  const keep = () => {
    const view = toRemembered(name(), isVaultFolder(host));
    const text = JSON.stringify(view);
    if (text === kept) return;
    kept = text;
    host.viewMemory?.write(view);
  };
  const record = () => {
    if (stopped || stopQueries) return;
    stopQueries = useNamedQueryStore.subscribe(keep);
    name();
  };

  const stopReady = onHostVaultReady(() => {
    stopReady();
    const datasetId = presentHostVaultDatasetId();
    const asked = useNamedQueryStore
      .getState()
      .queries.some((query) => query.producer.kind === "remote" && query.producer.plan.sourceId === datasetId);
    const view = readRemembered(host.viewMemory?.read());
    if (cancelled || asked || !datasetId || !view) return record();
    useHostShownStore.setState({ restoring: true });
    restore(host, datasetId, view)
      .catch((error: unknown) => console.warn("Semantra: the last view could not be shown again.", error))
      .finally(() => {
        useHostShownStore.setState({ restoring: false });
        record();
        // What came back may be less than was kept (a note deleted since).
        if (!stopped) keep();
      });
  });

  return () => {
    stopped = true;
    stopReady();
    stopQueries?.();
    useHostShownStore.setState({ nodeIds: [], restoring: false });
  };
};
