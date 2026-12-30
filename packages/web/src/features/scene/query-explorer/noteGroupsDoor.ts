import { toast } from "sonner";

import { groupByMeaning } from "./groupByMeaning";
import { cancelNoteGroupsRequest, useNoteGroupsRequestStore, type NoteGroupsRequest } from "./noteGroupsRequest";

import { useGraphStore } from "@/entities/brain/store";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { embedNotice } from "@/entities/query/lib/importedConnector/embedNotice";
import { SimilarDeclinedError } from "@/entities/query/lib/importedConnector/hostEmbed";
import { storesMeaning } from "@/entities/query/lib/importedConnector/meaning";
import { isMeaningPending, useMeaningPendingStore } from "@/entities/query/lib/importedConnector/meaningPending";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import { DEFAULT_NOTE_GROUPS, isNoteGroupsQuery, noteGroupsQueryId } from "@/entities/query/model/noteGroups";
import { activeNoteGroups, groupsScene } from "@/entities/query/model/oneGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { runHostCommand } from "@/features/host-vault/hostCommandRunner";
import { askVaultMeaning, hostVaultDatasetId, isVaultMeaningUnfinished, vaultReadSettled } from "@/features/host-vault/hostVaultSync";
import { frameArrival } from "@/features/scene/camera/arrivalFraming";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { getHost } from "@/shared/host/currentHost";
import { similarMode, similarSettingsAction } from "@/shared/host/similarAccess";
import { errorMessage } from "@/shared/lib/errors";

/**
 * The way in to "Group by meaning" for a person: the Group menu, the canvas menu, Obsidian's command
 * and the palette's `group by meaning`. It runs {@link groupByMeaning} only once Similar has
 * finished, so no one gets sinks over part of their notes; asked earlier, it waits and runs by itself.
 */

export const NO_MEANING = "Similar has not read these notes, so they cannot be grouped by meaning.";
export const NO_NOTES = "There are no notes here to group by meaning.";

/** `waiting`: Similar has notes still to read. `none`: there is no meaning here, and none is coming. */
export type NoteGroupsReadiness = "ready" | "waiting" | "none";

export const noteGroupsReadiness = (datasetId: string): NoteGroupsReadiness => {
  // With Similar off, nothing is coming.
  if (isMeaningPending(datasetId) || isVaultMeaningUnfinished(datasetId)) return similarMode() === "off" ? "none" : "waiting";
  const dataset = getImportedDataset(datasetId);
  return dataset && storesMeaning(dataset) ? "ready" : "none";
};

/** The host can ask again about a Similar that is off, so "Group by meaning" can still be offered. */
const canAskAgain = (datasetId: string): boolean =>
  datasetId === hostVaultDatasetId() && similarMode() === "off" && getHost().allowSimilar !== undefined;

export interface GroupableDataset {
  datasetId: string;
  name: string;
  readiness: NoteGroupsReadiness;
}

/** The Scene's Datasets with notes that have meaning, or can get it. */
export const groupableDatasets = (): GroupableDataset[] =>
  [...useSceneDataSourceStore.getState().attachedSources.values()]
    .map(({ sourceId, sourceName }) => ({ datasetId: sourceId, name: sourceName, readiness: noteGroupsReadiness(sourceId) }))
    .filter(({ datasetId, readiness }) => readiness !== "none" || canAskAgain(datasetId));

/** {@link groupableDatasets}, read again as notes come, go and get their meaning. */
export const useGroupableDatasets = (): GroupableDataset[] => {
  useSceneDataSourceStore((state) => state.attachedSources);
  useImportedDatasetStore((state) => state.datasets);
  useMeaningPendingStore((state) => state.pending);
  return groupableDatasets();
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

/** What groups the Scene now, kept lines too, as far as a person chooses it. */
const choiceKey = (): string =>
  JSON.stringify(
    useNamedQueryStore
      .getState()
      .queries.filter(groupsScene)
      .map(({ id, producer }) => [id, producer.kind === "grouping" ? groupingSpecKey(producer) : null]),
  );

/** Stops what listens for the waiting request, once there is none. */
const watchRequest = (request: NoteGroupsRequest): void => {
  const again = () => void tryRequest(request);
  const chosen = choiceKey();
  const stops = [
    useMeaningPendingStore.subscribe(again),
    useImportedDatasetStore.subscribe(again),
    useSceneDataSourceStore.subscribe(again),
    useNamedQueryStore.subscribe(() => choiceKey() !== chosen && cancelNoteGroupsRequest()),
    // Similar words its own failure, and a no needs no answer.
    embedNotice.onEnd(cancelNoteGroupsRequest),
    useNoteGroupsRequestStore.subscribe((state) => {
      if (state.request === request) return;
      for (const stop of stops) stop();
      if (!state.request) embedNotice.waitForGroups(null);
    }),
  ];
};

/** Runs `request` if Similar is ready, waits if it is not yet, and drops it when nothing will come. */
const tryRequest = async (request: NoteGroupsRequest): Promise<void> => {
  const { datasetId, count } = request;
  // A vault being read right now shows what the cache held before it knows what is still to embed.
  await vaultReadSettled();
  if (useNoteGroupsRequestStore.getState().request !== request) return;
  const isVault = datasetId === hostVaultDatasetId();
  if (!getImportedDataset(datasetId) || !useSceneDataSourceStore.getState().attachedSources.has(datasetId)) return cancelNoteGroupsRequest();
  const readiness = noteGroupsReadiness(datasetId);
  if (readiness === "waiting") {
    // The vault's notes are read only once asked for, and this asks: waiting must end.
    if (isVault) askVaultMeaning();
    embedNotice.waitForGroups(cancelNoteGroupsRequest);
    return;
  }
  cancelNoteGroupsRequest();
  if (readiness === "none") {
    toast.warning(NO_MEANING, ...withSettingsButton());
    return;
  }
  // The vault opens with nothing drawn, and sinks over an empty Scene would sort nothing a person can see.
  if (isVault && useGraphStore.getState().brain.graph.order === 0) runHostCommand({ kind: "show-vault" });
  const error = await groupByMeaning(datasetId, count ?? noteGroupCountOf(datasetId) ?? DEFAULT_NOTE_GROUPS).then(() => {
    const { queries, status } = useNamedQueryStore.getState();
    const query = queries.find(({ id }) => id === noteGroupsQueryId(datasetId));
    return query && status[query.handle]?.error;
  }, (cause: unknown) => errorMessage(cause, NO_MEANING));
  if (error) {
    toast.error(error, ...(error === new SimilarDeclinedError().message ? withSettingsButton() : []));
    return;
  }
  // Every sink in view while the notes move into them. A narrow pane does this for any grouping (`hostFit.ts`).
  if (getHost().preferredLayout !== "thin") {
    frameArrival([...useSimulationStore.getState().nodeLookup.keys()], { datasetLoad: false, intoEmptyScene: true, fresh: true });
  }
};

/**
 * Groups the Dataset's notes into `count` sinks, now or as soon as Similar has read them, or says why
 * not. With no count: the last one, else the default. The newest ask replaces one still waiting.
 */
export const groupNotesByMeaning = async (datasetId: string, count?: number): Promise<void> => {
  // Picking it is the ask: a host with Similar off lets itself ask again, its own question first.
  if (noteGroupsReadiness(datasetId) === "none" && canAskAgain(datasetId)) getHost().allowSimilar?.();
  const request: NoteGroupsRequest = { datasetId, ...(count === undefined ? {} : { count }) };
  useNoteGroupsRequestStore.setState({ request });
  watchRequest(request);
  await tryRequest(request);
};

/** `group by meaning` with no Dataset named: the one grouped already, else the vault, else the first with notes. */
export const groupSceneByMeaning = async (): Promise<void> => {
  const groupable = groupableDatasets();
  const active = activeNoteGroups(useNamedQueryStore.getState().queries)?.producer.datasetId;
  const pick = [active, hostVaultDatasetId()].map((id) => groupable.find(({ datasetId }) => datasetId === id)).find(Boolean) ?? groupable[0];
  if (pick) await groupNotesByMeaning(pick.datasetId);
  else toast.warning(NO_NOTES);
};
