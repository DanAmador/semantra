import { runHostCommand } from "./hostCommandRunner";
import { markOpenedFromScene } from "./sceneOpenMemory";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { isImportedDatasetId, parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { registerImportedNodeAction } from "@/entities/query/lib/importedConnector/nodeActions";
import type { NodeContextAction } from "@/entities/query/model/connector";
import { isObsidianDataset } from "@/features/obsidian-connector/obsidianDataset";
import { foldHubOf } from "@/features/scene/derivation/fold/foldHubLabel";
import { getHost } from "@/shared/host/currentHost";
import type { HostPort } from "@/shared/host/hostPort";

/** The vault path of a node of a vault Dataset, whatever its kind; null for a node of any other Dataset. */
const vaultNodePath = (sceneId: string): string | null => {
  const parsed = parseImportedSceneId(sceneId);
  if (!parsed || !isImportedDatasetId(parsed.datasetId) || !isObsidianDataset(parsed.datasetId)) return null;
  return parsed.rawId;
};

/** The vault path of a note node of a vault Dataset; null for a folder, a tag, or any other node. */
export const vaultNotePath = (sceneId: string): string | null => {
  const path = vaultNodePath(sceneId);
  return path !== null && /\.md$/i.test(path) ? path : null;
};

export type VaultNodeActionKind = "open-note" | "open-canvas" | "show-folder";

/**
 * What a vault node offers, by its kind; null when it offers nothing. A note opens, a Canvas file
 * opens, a folder shows only itself. A tag, a bookmark group and a Canvas's text, web or group card
 * have no document to open. `nodeType` is the node's kind, the only way a folder named like a note
 * ("notes.md") is told from a note.
 */
export const vaultNodeActionKind = (sceneId: string, nodeType: string | undefined): VaultNodeActionKind | null => {
  const path = vaultNodePath(sceneId);
  if (path === null) return null;
  if (nodeType?.toLowerCase() === "folder") return "show-folder";
  if (/\.canvas$/i.test(path)) return "open-canvas";
  if (/\.md$/i.test(path)) return "open-note";
  return null;
};

/** Obsidian's own gesture for opening, as this computer names it: ⌘ on a Mac, Ctrl elsewhere. */
export const openClickLabel = (): string => (getHost().apple ? "⌘ Click" : "Ctrl Click");

const openVaultPath = (host: HostPort, path: string, event: MouseEvent | null): void => {
  if (!host.openNote) return;
  markOpenedFromScene(path);
  host.openNote(path, event);
};

/** Opens a vault note in the host, as the note card's Open action does (Cmd or Ctrl opens a new tab). */
export const openVaultNote = (nodeId: string, event: MouseEvent | null = null): boolean => {
  const host = getHost();
  const path = vaultNotePath(nodeId);
  if (!host.openNote || path === null) return false;
  openVaultPath(host, path, event);
  return true;
};

/**
 * Cmd-click (Ctrl-click off a Mac) on a vault note opens it (obsidian-launch 317), the host reading
 * the same keys. False when the click is not that, so it selects as before: Shift collects, a folded
 * Group's hub belongs to its Group (its menu has no Open note either), and no other node opens.
 */
export const openNoteOnModClick = (
  nodeId: string,
  keys: { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean },
): boolean => {
  const host = getHost();
  if (!host.openNote || keys.shift || !(getHost().apple ? keys.meta : keys.ctrl)) return false;
  const { brain } = useGraphStore.getState();
  const type = brain.graph.hasNode(nodeId) ? (brain.graph.getNodeAttribute(nodeId, "type")) : undefined;
  const path = vaultNodePath(nodeId);
  if (path === null || vaultNodeActionKind(nodeId, type) !== "open-note" || foldHubOf(brain, nodeId)) return false;
  openVaultPath(host, path, new MouseEvent("click", { ctrlKey: keys.ctrl, altKey: keys.alt, metaKey: keys.meta }));
  return true;
};

/**
 * The vault's node actions, which the `imported` connector lists in the Explore menu and the
 * Inspector beside its other node actions. They are registered only with a host that can open
 * ({@link startVaultNodeActions}), so the web app lists none. `event` is the click on the action:
 * Cmd or Ctrl opens in a new tab (the host reads the modifiers). An open is remembered, so the
 * follow highlights the note it opens without moving the camera the person is already looking
 * through.
 */
export const vaultNodeActions = (host: HostPort): NodeContextAction[] => {
  const open = (id: VaultNodeActionKind, label: string, hint?: string): NodeContextAction => ({
    id: `vault:${id}`,
    label,
    ...(hint ? { hint } : {}),
    role: "open",
    title: "Cmd or Ctrl click opens a new tab",
    appliesTo: (node: BrainNodeAttributes) => vaultNodeActionKind(node.id, node.type) === id,
    run: ({ nodeId, event }) => {
      const path = vaultNodePath(nodeId);
      if (path !== null) openVaultPath(host, path, event ?? null);
    },
  });
  return [
    open("open-note", "Open note", openClickLabel()),
    open("open-canvas", "Open Canvas"),
    {
      id: "vault:show-folder",
      label: "Show only this folder",
      role: "open",
      appliesTo: (node) => vaultNodeActionKind(node.id, node.type) === "show-folder",
      run: ({ nodeId }) => {
        const path = vaultNodePath(nodeId);
        if (path !== null) runHostCommand({ kind: "show-items", items: { notes: [], folders: [path] } });
      },
    },
  ];
};

/** Lists the vault's node actions on the `imported` connector while the host can open; returns how to take them back. */
export const startVaultNodeActions = (host: HostPort): (() => void) => {
  if (!host.openNote) return () => undefined;
  const undo = vaultNodeActions(host).map(registerImportedNodeAction);
  return () => undo.forEach((remove) => remove());
};
