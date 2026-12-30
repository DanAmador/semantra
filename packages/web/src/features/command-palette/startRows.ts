import { recentRows } from "./recentNodes";
import { sceneNodeIdOf, SCENE_NODE_ROW_PREFIX } from "./sceneNodeRows";

import type { CommandCandidate } from "@/entities/query/command/text";
import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";
import { importedSceneId, isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { runHostCommand } from "@/features/host-vault/hostCommandRunner";
import { presentHostVaultDatasetId } from "@/features/host-vault/hostVaultSync";
import { getHost } from "@/shared/host/currentHost";

/**
 * What the palette lists before anything is typed: the note open in the host's editor, then the last
 * few notes (or nodes) the person was at. One that the Scene shows is selected and framed, as any
 * search hit is; one it does not show is brought in with its links.
 */
export const RECENTS_SHOWN = 5;
export const OPEN_NOW = "open now";

const NOTE_ROW_PREFIX = "vault-note:";
export const isVaultNoteRow = (row: { id: string }): boolean => row.id.startsWith(NOTE_ROW_PREFIX);

/** Shows the note of a {@link isVaultNoteRow} row, with its links. */
export const showVaultNote = (row: { id: string }): void =>
  runHostCommand({ kind: "local-view", path: row.id.slice(NOTE_ROW_PREFIX.length), depth: 1 });

const noteName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

export const startRows = (
  recentIds: readonly string[],
  entities: readonly CommandEntity[],
  isActive: (id: string) => boolean,
): CommandCandidate[] => {
  const host = getHost();
  const datasetId = presentHostVaultDatasetId();
  const selected = recentRows(recentIds, entities, isActive);
  if (!datasetId || !isImportedDatasetId(datasetId)) return selected.slice(0, RECENTS_SHOWN);

  const open = host.activeNote.get();
  const noteRow = (path: string): CommandCandidate => {
    const sceneId = importedSceneId(datasetId, path);
    const [shown] = recentRows([sceneId], entities, isActive);
    const { hint: _kind, ...row } = shown ?? {
      id: `${NOTE_ROW_PREFIX}${path}`,
      label: noteName(path),
      group: "Traversal" as const,
      confidence: 1,
      program: { sourceText: noteName(path), statements: [] },
      commands: [],
      diagnostics: [],
      chips: [],
      disabled: false,
    };
    return path === open ? { ...row, hint: OPEN_NOW } : row;
  };
  const rows = [
    ...(open ? [noteRow(open)] : []),
    ...(host.recentNotes?.() ?? []).filter((path) => path !== open).map(noteRow),
    // What was picked in the Scene, tags and folders too: after the notes the person had open.
    ...selected.map(({ hint: _kind, ...row }) => row),
  ];
  const seen = new Set<string>();
  const once = rows.filter((row) => {
    const key = row.id.startsWith(SCENE_NODE_ROW_PREFIX) ? sceneNodeIdOf(row) : importedSceneId(datasetId, row.id.slice(NOTE_ROW_PREFIX.length));
    return !seen.has(key) && Boolean(seen.add(key));
  });
  return once.slice(0, RECENTS_SHOWN + (open ? 1 : 0));
};
