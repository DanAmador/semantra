import { runHostCommand } from "./hostCommandRunner";
import { markOpenedFromScene } from "./sceneOpenMemory";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { isImportedDatasetId, parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { registerImportedNodeAction } from "@/entities/query/lib/importedConnector/nodeActions";
import type { NodeContextAction } from "@/entities/query/model/connector";
import { isObsidianDataset } from "@/features/obsidian-connector/obsidianDataset";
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

/**
 * The vault's node actions, which the `imported` connector lists in the Explore menu and the
 * Inspector beside its other node actions. They are registered only with a host that can open
 * ({@link startVaultNodeActions}), so the web app lists none. `event` is the click on the action:
 * Cmd or Ctrl opens in a new tab (the host reads the modifiers). An open is remembered, so the
 * follow highlights the note it opens without moving the camera the person is already looking
 * through.
 */
export const vaultNodeActions = (host: HostPort): NodeContextAction[] => {
  const open = (id: VaultNodeActionKind, label: string): NodeContextAction => ({
    id: `vault:${id}`,
    label,
    role: "open",
    title: "Cmd or Ctrl click opens a new tab",
    appliesTo: (node: BrainNodeAttributes) => vaultNodeActionKind(node.id, node.type) === id,
    run: ({ nodeId, event }) => {
      const path = vaultNodePath(nodeId);
      if (path === null || !host.openNote) return;
      markOpenedFromScene(path);
      host.openNote(path, event ?? null);
    },
  });
  return [
    open("open-note", "Open note"),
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
