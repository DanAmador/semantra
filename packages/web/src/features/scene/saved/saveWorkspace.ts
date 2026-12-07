import { storeDatasetCopies } from "./datasetCopies";
import { serializeWorkspaceWithPhysics } from "./scenePhysics";

import { WORKSPACE_FILES_BUCKET } from "@/features/saved-workspaces/datasetFileStorage";
import {
  accountClient,
  createSavedWorkspace,
  overwriteSavedWorkspace,
  type SavedWorkspaceSummary,
} from "@/features/saved-workspaces/savedWorkspaceApi";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

/**
 * A Save (#219): the Scene's doc, and its imported Datasets' files in the Account's private bucket,
 * so the Workspace opens anywhere with its data. The doc is taken first, so what is saved is the
 * Scene as it was when Save was pressed.
 */
const snapshot = async () => {
  const doc = serializeWorkspaceWithPhysics();
  const revision = useSceneSessionStore.getState().revision;
  const { client, userId } = await accountClient();
  const datasets = await storeDatasetCopies(client, WORKSPACE_FILES_BUCKET, userId);
  return { doc, datasets, revision };
};

export const saveNewWorkspace = async (name: string): Promise<SavedWorkspaceSummary> => {
  const { doc, datasets, revision } = await snapshot();
  const saved = await createSavedWorkspace(name, doc, datasets);
  useSceneSessionStore.getState().markClean(revision);
  return saved;
};

export const saveOverWorkspace = async (id: string): Promise<SavedWorkspaceSummary> => {
  const { doc, datasets, revision } = await snapshot();
  const saved = await overwriteSavedWorkspace(id, doc, datasets);
  useSceneSessionStore.getState().markClean(revision);
  return saved;
};
