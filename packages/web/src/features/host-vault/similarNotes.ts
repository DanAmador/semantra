import { toast } from "sonner";

import { runHostCommand } from "./hostCommandRunner";
import { askVaultMeaning, presentHostVaultDatasetId } from "./hostVaultSync";
import { setSimilarNotesPalette, SIMILAR_ROW_PREFIX, type SimilarNotesPalette } from "./similarNotesPalette";
import { vaultNotePath } from "./vaultNodeAction";

import type { CommandCandidate } from "@/entities/query/command/text";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { isImportedDatasetId, parseImportedSceneId, importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { datasetMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { useMeaningPendingStore } from "@/entities/query/lib/importedConnector/meaningPending";
import { registerImportedNodeAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { datasetAnchorSinkDescriptorId, readDatasetAnchorSinkId, type SemanticQueryResultEntry } from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { sinkResultEntry, useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { noteGroupsReadiness } from "@/features/scene/query-explorer/noteGroupsDoor";
import { removeStructuralQuery } from "@/features/scene/query-explorer/structuralQueryControls";
import type { HostPort } from "@/shared/host/hostPort";
import { createSemanticSink, resolveRadius01, toSemanticSinkColorHex } from "@/shared/lib/sinks";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";

/**
 * "Similar notes" (obsidian-launch 313): a note's menu row and the palette's rows. It is a sink
 * anchored on the note's stored vector, so it pulls the notes nearest in meaning, named, and nothing
 * is embedded for it. One at a time: asking for another note takes the last one away.
 */

/** How many notes it pulls, beside the note itself. */
export const SIMILAR_NOTES_SHOWN = 8;
/** How many notes a typed name offers. */
const NAMES_OFFERED = 5;

const nameOf = (nodeId: string): string => {
  const compact = getImportedDataset(parseImportedSceneId(nodeId)?.datasetId ?? "")?.index.compact;
  const node = compact?.indexOf(nodeId) ?? -1;
  return (node >= 0 && compact?.label(node)) || (vaultNotePath(nodeId) ?? nodeId);
};

export const showSimilarNotes = (host: HostPort, nodeId: string): void => {
  const datasetId = parseImportedSceneId(nodeId)?.datasetId;
  if (!datasetId) return;
  // Picking the row is the ask: a host with Similar off lets itself ask again, and the pass starts.
  host.allowSimilar?.();
  askVaultMeaning();
  // The nearest notes of the whole vault: a sink pulls only what the Scene holds.
  runHostCommand({ kind: "show-vault" });

  const store = useNamedQueryStore.getState();
  const id = datasetAnchorSinkDescriptorId(nodeId);
  for (const query of store.queries) {
    const anchor = readDatasetAnchorSinkId(query.id);
    if (anchor && anchor.groupCount === undefined) removeStructuralQuery(query.id);
  }
  const taken = queryHandleSet(useNamedQueryStore.getState().queries);
  const title = nameOf(nodeId);
  const made = createSemanticSink([]);
  const query: NamedQuery = {
    id,
    handle: uniqueHandle(slugifyHandle(`similar to ${title}`), taken),
    label: `Similar to ${title}`,
    resultId: semanticSinkQueryResultId(id),
    origin: "user",
    enabled: true,
    labelsEnabled: true,
    action: "attract",
    // The note itself is one of the matches; any note with a likeness above the vault's mean may follow it.
    producer: { kind: "sink", text: title, threshold01: 0, limit: SIMILAR_NOTES_SHOWN + 1, scope: "attached-scene" },
    params: { color: toSemanticSinkColorHex(made.color), radius: resolveRadius01(made), shell: made.shell },
  };
  useNamedQueryStore.getState().upsert(query);

  const dataset = getImportedDataset(datasetId);
  if (dataset && noteGroupsReadiness(datasetId) === "ready" && !datasetMeaning(dataset)?.vectors.has(nodeId)) {
    toast.warning(`Similar has not read “${title}”, so it has no similar notes.`);
  }
};

/** `similar`, `similar notes`, `similar to <name>`, `similar notes <name>`. */
const SIMILAR_TEXT = /^similar(?:\s+notes?)?(\s+to)?(?:\s+(.*))?$/i;

/** The one selected note, else the note open in Obsidian. */
const noteAtHand = (datasetId: string): string | null => {
  const selected = [...getActiveSelectedIds()];
  const open = useHostActiveNoteStore.getState().sceneId;
  const candidate = selected.length === 1 ? selected[0] : open;
  return candidate && parseImportedSceneId(candidate)?.datasetId === datasetId && vaultNotePath(candidate) !== null ? candidate : null;
};

/** The vault's notes called like `name`: the name itself first, then names starting with it, then holding it. */
const notesCalled = (datasetId: string, name: string): string[] => {
  const compact = getImportedDataset(datasetId)?.index.compact;
  if (!compact || !isImportedDatasetId(datasetId)) return [];
  const wanted = name.toLowerCase();
  const ranked: [number, string, string][] = [];
  for (let node = 0; node < compact.nodeCount; node += 1) {
    const label = (compact.label(node) ?? "").toLowerCase();
    if (!label.includes(wanted)) continue;
    const id = importedSceneId(datasetId, compact.rawId(node));
    if (vaultNotePath(id) === null) continue;
    ranked.push([label === wanted ? 0 : label.startsWith(wanted) ? 1 : 2, label, id]);
  }
  return ranked
    .sort(([a, x], [b, y]) => a - b || x.localeCompare(y))
    .slice(0, NAMES_OFFERED)
    .map(([, , id]) => id);
};

const row = (id: string, label: string, disabled = false): CommandCandidate => ({
  id: `${SIMILAR_ROW_PREFIX}${id}`,
  label,
  group: "Structural",
  confidence: 1,
  program: { sourceText: "", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled,
});

const NONE = { rows: [], only: false };

export const similarRows: SimilarNotesPalette["rows"] = (text) => {
  const datasetId = presentHostVaultDatasetId();
  if (!datasetId) return NONE;
  const query = text.trim();
  const read = SIMILAR_TEXT.exec(query);
  if (!read) return NONE;
  const to = read[1] !== undefined;
  const name = read[2]?.trim() ?? "";
  if (!name) {
    const note = noteAtHand(datasetId);
    return {
      rows: [note ? row(note, `Similar notes to ${nameOf(note)}`) : row("none", "Similar notes: type “similar to” and a note's name", true)],
      only: to,
    };
  }
  const found = notesCalled(datasetId, name);
  if (found.length === 0) return to ? { rows: [row("none", `No note called “${name}”`, true)], only: true } : NONE;
  return { rows: found.map((id) => row(id, `Similar notes to ${nameOf(id)}`)), only: true };
};

/** One note pulled by a note's Similar notes magnet, nearest first. */
export interface SimilarNoteMatch {
  nodeId: string;
  label: string;
  score: number;
}

export type SimilarNotesListState =
  | { status: "inactive" }
  | { status: "reading"; notes: SimilarNoteMatch[] }
  | { status: "ready"; notes: SimilarNoteMatch[] };

/**
 * The notes found by the Similar notes magnet anchored on `nodeId`, nearest first, without `nodeId`
 * itself. Inactive whenever no enabled Similar notes magnet is on `nodeId`; `reading` while the
 * vault's notes are still being read or the magnet has not scored yet.
 */
export const similarNotesFor = (
  nodeId: string,
  queries: readonly NamedQuery[],
  entries: Record<string, SemanticQueryResultEntry>,
  reading?: boolean,
): SimilarNotesListState => {
  const id = datasetAnchorSinkDescriptorId(nodeId);
  const active = queries.some((query) => query.id === id && query.enabled);
  if (!active) return { status: "inactive" };

  const entry = sinkResultEntry(entries, id);
  const notes: SimilarNoteMatch[] = (entry?.rows ?? [])
    .filter((match) => match.nodeId !== nodeId && match.inScene && match.passesThreshold)
    .sort((a, b) => b.score - a.score || a.rank - b.rank)
    .slice(0, SIMILAR_NOTES_SHOWN)
    .map((match) => ({
      nodeId: match.nodeId,
      label: match.label?.trim() || nameOf(match.nodeId),
      score: match.score,
    }));

  const datasetId = parseImportedSceneId(nodeId)?.datasetId;
  const datasetReading = reading ?? (datasetId ? noteGroupsReadiness(datasetId) === "waiting" : false);
  const entryWaiting =
    !entry ||
    entry.statuses.some((status) => status.status === "waiting" || status.status === "fetching") ||
    (entry.updatedAt === undefined && entry.rows.length === 0);

  if (datasetReading || (entryWaiting && notes.length === 0)) {
    return { status: "reading", notes };
  }
  return { status: "ready", notes };
};

/** Reactive Similar notes list for the inspected note. */
export const useSimilarNotes = (nodeId: string): SimilarNotesListState => {
  const queries = useNamedQueryStore((state) => state.queries);
  const entries = useSemanticQueryResultStore((state) => state.entries);
  useMeaningPendingStore((state) => state.pending);
  return similarNotesFor(nodeId, queries, entries);
};

/** Lists "Similar notes" on a vault's notes and in the palette, in a build that has Similar; returns how to take both back. */
export const startSimilarNotes = (host: HostPort): (() => void) => {
  if (!host.readAsset) return () => undefined;
  const removeAction = registerImportedNodeAction({
    id: "vault:similar-notes",
    label: "Similar notes",
    title: "Pulls together the notes nearest in meaning to this one",
    appliesTo: (node) => vaultNotePath(node.id) !== null,
    run: ({ nodeId }) => showSimilarNotes(host, nodeId),
  });
  const removePalette = setSimilarNotesPalette({
    rows: similarRows,
    run: (rowId) => showSimilarNotes(host, rowId.slice(SIMILAR_ROW_PREFIX.length)),
  });
  return () => {
    removeAction();
    removePalette();
  };
};
