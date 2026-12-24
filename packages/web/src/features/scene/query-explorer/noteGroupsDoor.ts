import { toast } from "sonner";

import { groupByMeaning } from "./groupByMeaning";

import { useGraphStore } from "@/entities/brain/store";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { SIMILAR_WAITS_ID } from "@/entities/query/lib/importedConnector/embedNotice";
import { SimilarDeclinedError } from "@/entities/query/lib/importedConnector/hostEmbed";
import { storesMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { isMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { DEFAULT_NOTE_GROUPS, isNoteGroupsQuery, noteGroupsQueryId } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { runHostCommand } from "@/features/host-vault/hostCommandRunner";
import { askVaultMeaning, hostVaultDatasetId, isVaultMeaningUnfinished, vaultReadSettled } from "@/features/host-vault/hostVaultSync";
import { similarMode, similarSettingsAction } from "@/shared/host/similarAccess";

/**
 * The way in to "Group by meaning" for a person: the canvas menu and Obsidian's command. It runs
 * {@link groupByMeaning} only once Similar has finished, so no one gets sinks over part of their notes.
 */

export const WAITS_FOR_SIMILAR = "Group by meaning waits for Similar to finish reading your notes. Run it again when Similar is ready.";
export const NO_MEANING = "Similar has not read these notes, so they cannot be grouped by meaning.";

/** `waiting`: Similar has notes still to read. `none`: there is no meaning here, and none is coming. */
export type NoteGroupsReadiness = "ready" | "waiting" | "none";

export const noteGroupsReadiness = (datasetId: string): NoteGroupsReadiness => {
  // With Similar off, nothing is coming.
  if (isMeaningPending(datasetId) || isVaultMeaningUnfinished(datasetId)) return similarMode() === "off" ? "none" : "waiting";
  const dataset = getImportedDataset(datasetId);
  return dataset && storesMeaning(dataset) ? "ready" : "none";
};

/** A message that needs Similar carries the button that opens its setting, and stays long enough to press it. */
const withSettingsButton = () => {
  const action = similarSettingsAction();
  return action ? [{ action, duration: 10_000 }] : [];
};

/** The number the Dataset's notes were last grouped into, or null when they never were. */
export const noteGroupCountOf = (datasetId: string): number | null => {
  const query = useNamedQueryStore.getState().queries.find(({ id }) => id === noteGroupsQueryId(datasetId));
  return query && isNoteGroupsQuery(query) ? query.producer.count : null;
};

/** Groups the Dataset's notes into `count` sinks, or says why not. With no count: the last one, else the default. */
export const groupNotesByMeaning = async (datasetId: string, count?: number): Promise<void> => {
  // A vault being read right now shows what the cache held before it knows what is still to embed.
  await vaultReadSettled();
  const isVault = datasetId === hostVaultDatasetId();
  const readiness = noteGroupsReadiness(datasetId);
  if (readiness === "waiting") {
    // The vault's notes are read only once asked for, and this asks: waiting must end.
    if (isVault) askVaultMeaning();
    toast.info(WAITS_FOR_SIMILAR, { id: SIMILAR_WAITS_ID });
    return;
  }
  if (readiness === "none") {
    toast.warning(NO_MEANING, ...withSettingsButton());
    return;
  }
  // The vault opens with nothing drawn, and sinks over an empty Scene would sort nothing a person can see.
  if (isVault && useGraphStore.getState().brain.graph.order === 0) runHostCommand({ kind: "show-vault" });
  await groupByMeaning(datasetId, count ?? noteGroupCountOf(datasetId) ?? DEFAULT_NOTE_GROUPS);
  const { queries, status } = useNamedQueryStore.getState();
  const query = queries.find(({ id }) => id === noteGroupsQueryId(datasetId));
  const error = query && status[query.handle]?.error;
  if (error) toast.error(error, ...(error === new SimilarDeclinedError().message ? withSettingsButton() : []));
};
