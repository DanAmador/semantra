import type { HostGlue } from "./hostGlue";
import { onHostVaultReady, presentHostVaultDatasetId } from "./hostVaultSync";
import { noteName, showOnlyVaultItems, vaultDropQueryId } from "./vaultDrop";
import { showWholeVault } from "./wholeVault";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { lookupExplanation } from "@/entities/query/command/text/lookupExplanation";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, isImportedDatasetId, parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT, type RemoteQueryPlan } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { HostPort } from "@/shared/host/hostPort";
import { useHostShownStore } from "@/shared/store/hostShownStore";

/** A node picked in Search (or by `find`): the vault's id for it, its name, and how far out it was brought. */
export interface Pick {
  path: string;
  label: string;
  depth: 0 | 1 | 2;
}

/**
 * What the plugin's pane shows (ticket 318), read off the vault's enabled remote queries, so no
 * second record of it can drift: the whole vault, the notes and folders asked for (a drop, a Local
 * view) with the nodes picked in Search, or `part` for anything else drawn. Null when nothing of the
 * vault is asked for.
 */
export type VaultShown =
  | { kind: "whole" }
  | { kind: "items"; roots: { path: string; label: string }[]; hops: 1 | 2; picks: Pick[] }
  | { kind: "part" };

export const vaultShown = (queries: readonly NamedQuery[], datasetId: string): VaultShown | null => {
  const roots = new Map<string, string>();
  const picks = new Map<string, Pick>();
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
      // The same node asked for twice is said once, as far out as the further of the two.
      const depth = Math.max(operation.depth, picks.get(path)?.depth ?? 0) as Pick["depth"];
      picks.set(path, { path, label: operation.entity.label, depth });
    } else part = true;
  }
  if (roots.size + picks.size > 0) {
    return { kind: "items", roots: [...roots].map(([path, label]) => ({ path, label })), hops, picks: [...picks.values()] };
  }
  return part ? { kind: "part" } : null;
};

const isFile = (path: string): boolean => /\.(md|canvas)$/i.test(path);

/** The one note shown with its links, and how far out; null for anything else. */
export const shownNote = (shown: VaultShown | null): { path: string; hops: 1 | 2 } | null => {
  if (shown?.kind !== "items") return null;
  const depths = [...shown.roots.map(() => shown.hops), ...shown.picks.map((pick) => pick.depth)];
  const [path, ...others] = new Set([...shown.roots, ...shown.picks].map((item) => item.path));
  const hops = Math.max(...depths);
  return others.length === 0 && /\.md$/i.test(path) && hops > 0 ? { path, hops: hops as 1 | 2 } : null;
};

/**
 * The note whose neighbourhood the pane may swap for the open note's: the drop's, and all that was
 * brought into the Scene. A query of the person's own (a pick, an expanded node, another source) would
 * be switched off by a swap, so with one there the pane stays.
 */
export const followedNote = (queries: readonly NamedQuery[], datasetId: string): { path: string; hops: 1 | 2 } | null => {
  const only = queries.every((query) => {
    if (query.enabled === false) return true;
    if (query.producer.kind === "compound") return false;
    if (query.producer.kind !== "remote") return true;
    return query.id === vaultDropQueryId(datasetId);
  });
  return only ? shownNote(vaultShown(queries, datasetId)) : null;
};

/** What Obsidian calls it: a note or a Canvas by its file name, a tag with its `#`. */
const nameOf = (path: string, label: string): string => {
  if (isFile(path)) return noteName(path).replace(/\.canvas$/i, "");
  return path.startsWith("tag:") ? `#${path.slice("tag:".length)}` : label;
};

/** The line the pane says it with; null for the whole vault, which needs no words and no way back. */
export const shownLine = (shown: VaultShown | null, folderPaths: (path: string) => boolean): string | null => {
  if (!shown || shown.kind === "whole") return null;
  if (shown.kind === "part") return "Part of your vault";
  const all = new Map<string, { path: string; label: string; alone: boolean }>();
  for (const pick of shown.picks) all.set(pick.path, { path: pick.path, label: pick.label, alone: pick.depth === 0 });
  for (const root of shown.roots) all.set(root.path, { ...root, alone: false });
  const items = [...all.values()];
  const isFolder = (path: string) => !isFile(path) && folderPaths(path);
  const [first] = items;
  if (items.length === 1) {
    const { path, label, alone } = first;
    if (isFolder(path)) return `The ${label} folder`;
    return alone ? nameOf(path, label) : `${nameOf(path, label)} and its links`;
  }
  const folders = items.filter(({ path }) => isFolder(path)).length;
  const files = items.filter(({ path }) => isFile(path)).length;
  // A tag or a bookmark group among them is neither: the first is named, the rest counted.
  if (folders + files < items.length) return `${nameOf(first.path, first.label)} and ${items.length - 1} more`;
  const notes = `${files} ${files === 1 ? "note" : "notes"}`;
  const foldersSaid = `${folders} ${folders === 1 ? "folder" : "folders"}`;
  if (folders > 0) return files === 0 ? foldersSaid : `${notes} and ${foldersSaid}`;
  return items.every(({ alone }) => alone) ? notes : `${notes} and their links`;
};

/** Whether a vault path is a folder of the host's vault: some note or Canvas lies under it. */
export const isVaultFolder = (host: HostPort) => (path: string): boolean => {
  const vault = host.vault.get();
  const inside = (file: { path: string }) => file.path.startsWith(`${path}/`);
  return Boolean(vault?.notes.some(inside) || vault?.canvases?.some(inside));
};

/** What is kept across a reload, by the vault's own ids (a Dataset's id does not outlive the window). */
export type RememberedView =
  | { kind: "whole" }
  | {
      kind: "items";
      notes: string[];
      folders: string[];
      hops: 1 | 2;
      picks: Pick[];
      /** The one note shown was kept with the pin. */
      pinned?: true;
      /** The open note the pane had answered, so a restart swaps only for another one. */
      open?: string;
    };

export const toRemembered = (shown: VaultShown | null, isFolder: (path: string) => boolean): RememberedView | null => {
  if (!shown || shown.kind === "part") return null;
  if (shown.kind === "whole") return { kind: "whole" };
  const paths = shown.roots.map((root) => root.path);
  const notes = paths.filter(isFile);
  const folders = paths.filter((path) => !isFile(path) && isFolder(path));
  const { hops, picks } = shown;
  return notes.length + folders.length + picks.length === 0 ? null : { kind: "items", notes, folders, hops, picks };
};

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

const isPick = (value: unknown): value is Pick => {
  const pick = value as Partial<Pick> | null;
  return typeof pick?.path === "string" && typeof pick.label === "string" && [0, 1, 2].includes(pick.depth as number);
};

/** What the host kept, checked: it is a file another build may have written. */
export const readRemembered = (value: unknown): RememberedView | null => {
  if (typeof value !== "object" || value === null) return null;
  const view = value as Record<string, unknown>;
  if (view.kind === "whole") return { kind: "whole" };
  if (view.kind !== "items" || !isStrings(view.notes) || !isStrings(view.folders)) return null;
  const picks = Array.isArray(view.picks) ? view.picks.filter(isPick) : [];
  return {
    kind: "items",
    notes: view.notes,
    folders: view.folders,
    hops: view.hops === 2 ? 2 : 1,
    picks,
    ...(view.pinned === true ? { pinned: true } : {}),
    ...(typeof view.open === "string" ? { open: view.open } : {}),
  };
};

/** A command (Show in Semantra on a closed pane, say) says what to see: the remembered view stays away. */
let cancelled = false;
export const cancelShownRestore = (): void => {
  cancelled = true;
};

/** A pick asked for again exactly as Search asked for it, so the same dots come back. */
const pickAgain = async (datasetId: string, { path, label, depth }: Pick): Promise<void> => {
  const source = useSceneDataSourceStore.getState().attachedSources.get(datasetId);
  if (!source || !isImportedDatasetId(datasetId)) return;
  const entity = { id: importedSceneId(datasetId, path), label };
  const plan: RemoteQueryPlan = {
    kind: "remote",
    connectorId: source.connectorId,
    sourceId: datasetId,
    sourceName: source.sourceName,
    operation: { kind: "lookup", entity, depth, direction: "both", limit: LOOKUP_LIMIT_DEFAULT },
  };
  const proposal = proposalForPlan(plan, lookupExplanation(label, depth, source.sourceName));
  await runQueryCommand({ family: "remote", proposal }, { automatic: true });
};

const restore = async (host: HostPort, datasetId: string, view: RememberedView): Promise<void> => {
  // Nobody asked for it: Undo has nothing of it to take back.
  if (view.kind === "whole") return showWholeVault({ automatic: true });
  // Whatever was deleted or renamed since is left out; with nothing left, the start card stands.
  const vault = host.vault.get();
  const files = new Set([...(vault?.notes ?? []), ...(vault?.canvases ?? [])].map((file) => file.path));
  const notes = view.notes.filter((path) => files.has(path));
  const folders = view.folders.filter(isVaultFolder(host));
  // A drop switches the other queries off, so it goes before the picks.
  if (notes.length + folders.length > 0) await showOnlyVaultItems(datasetId, { notes, folders }, { hops: view.hops, automatic: true });
  // Asked of the vault's own nodes by id: a lookup by name alone could bring another note of that name.
  const nodes = getImportedDataset(datasetId)?.index.nodes;
  for (const pick of view.picks) {
    if (isImportedDatasetId(datasetId) && nodes?.has(importedSceneId(datasetId, pick.path))) await pickAgain(datasetId, pick);
  }
};

/**
 * A note or folder of the vault took another path: what was asked for by the old one is asked for by
 * the new one, so the read that follows draws it again and the pill says its new name.
 */
const renameShown = (datasetId: string, from: string, to: string): void => {
  if (!isImportedDatasetId(datasetId)) return;
  const label = (text: string) => text.replace(noteName(from), () => noteName(to));
  const renamed = useNamedQueryStore.getState().queries.flatMap((query): NamedQuery[] => {
    if (query.producer.kind !== "remote" || query.producer.plan.sourceId !== datasetId) return [];
    const { plan } = query.producer;
    const { operation } = plan;
    const under = (next: RemoteQueryPlan["operation"]): NamedQuery[] => [
      { ...query, ...(query.label ? { label: label(query.label) } : {}), producer: { ...query.producer, kind: "remote", plan: { ...plan, operation: next } } },
    ];
    if (operation.kind === "load" && operation.within?.roots.includes(from)) {
      return under({ ...operation, within: { ...operation.within, roots: operation.within.roots.map((root) => (root === from ? to : root)) } });
    }
    if (operation.kind === "lookup" && operation.entity.id === importedSceneId(datasetId, from)) {
      return under({ ...operation, entity: { ...operation.entity, id: importedSceneId(datasetId, to), label: label(operation.entity.label) } });
    }
    return [];
  });
  // The same view under another name: a pin on it stays.
  const { pinned } = useHostShownStore.getState();
  if (renamed.length > 0) useNamedQueryStore.getState().upsertMany(renamed);
  useHostShownStore.setState({ pinned });
};

/**
 * A reopened and a reloaded pane show the same (ticket 318): what was shown last, else the start
 * card. A reopen in the same session still has its queries, which the Scene's own restore draws; a
 * reload has none, so the view the host kept is asked for again. Also keeps the names of what was
 * asked for on the canvas, and the pin with the note it was put on.
 */
export const startShownMemory: HostGlue = (host) => {
  cancelled = false;
  let stopped = false;
  let stopQueries: (() => void) | null = null;
  let stopShown: (() => void) | null = null;
  let kept: string | null = null;
  let note: string | null = null;

  const name = (): VaultShown | null => {
    const datasetId = presentHostVaultDatasetId();
    const { queries } = useNamedQueryStore.getState();
    const shown = datasetId ? vaultShown(queries, datasetId) : null;
    const nodeIds = datasetId && isImportedDatasetId(datasetId) && shown?.kind === "items" ? [...new Set([...shown.roots, ...shown.picks].map((item) => importedSceneId(datasetId, item.path)))] : [];
    const now = shownNote(shown)?.path ?? null;
    // The one note the whole Scene is about: beside anything else its dots are not all links of it.
    const subject = datasetId && followedNote(queries, datasetId) ? nodeIds[0] : null;
    const before = useHostShownStore.getState();
    // A pin holds the note it was put on, not whatever is asked for next.
    const pinned = before.pinned && now !== null && now === note;
    note = now;
    if (nodeIds.join("\n") !== before.nodeIds.join("\n") || subject !== before.subject || pinned !== before.pinned) {
      useHostShownStore.setState({ nodeIds, subject, pinned });
    }
    return shown;
  };
  const keep = () => {
    let view = toRemembered(name(), isVaultFolder(host));
    const { pinned, answered } = useHostShownStore.getState();
    if (view?.kind === "items" && note !== null) view = { ...view, ...(pinned ? { pinned } : {}), ...(answered !== null ? { open: answered } : {}) };
    const text = JSON.stringify(view);
    if (text === kept) return;
    kept = text;
    host.viewMemory?.write(view);
  };
  const record = () => {
    if (stopped || stopQueries) return;
    const datasetId = presentHostVaultDatasetId();
    note = datasetId ? (shownNote(vaultShown(useNamedQueryStore.getState().queries, datasetId))?.path ?? null) : null;
    stopQueries = useNamedQueryStore.subscribe(keep);
    stopShown = useHostShownStore.subscribe(keep);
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
        // A view kept with no open note beside it (an older build's) stands until another note is opened.
        // One a command replaced while it came back says nothing of what stands now.
        const items = view.kind === "items" && !cancelled ? view : null;
        useHostShownStore.setState({ restoring: false, pinned: items?.pinned === true, answered: items?.open ?? host.activeNote.get() });
        record();
        // What came back may be less than was kept (a note deleted since).
        if (!stopped) keep();
      });
  });

  const stopRenames = host.onRename?.((from, to) => {
    const datasetId = presentHostVaultDatasetId();
    if (datasetId) renameShown(datasetId, from, to);
  });

  return () => {
    stopped = true;
    stopReady();
    stopQueries?.();
    stopShown?.();
    stopRenames?.();
    useHostShownStore.setState({ nodeIds: [], subject: null, restoring: false });
  };
};
