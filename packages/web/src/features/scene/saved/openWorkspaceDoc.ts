import { applyWorkspacePhysics } from "./scenePhysics";

import { useGraphStore } from "@/entities/brain/store";
import { hydrateWorkspace, type WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";


/** What `/scene` opens once the Scene it held was saved (#219): no Datasets, no queries. */
export const EMPTY_WORKSPACE_DOC: WorkspaceDocV1 = { version: 1, sources: [], namedQueries: [] };

/**
 * Puts a Workspace doc in the Scene: the canonical live-restore sequence, the same as a share
 * link's and `SceneTopBar.handleImport`'s. Hydrate replaces, it never layers.
 */
export const openWorkspaceDoc = async (doc: WorkspaceDocV1): Promise<void> => {
  await hydrateWorkspace(doc);
  applyWorkspacePhysics(doc);
  await runSceneRestore({ force: true });
  useGraphStore.getState().requestResync();
};
