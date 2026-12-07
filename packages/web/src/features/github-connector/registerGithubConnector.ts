import { loadCommitsAction } from "./loadCommitsAction";
import { GithubConnectPane } from "./ui/GithubConnectPane";

import { registerImportedNodeAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { registerConnectPane } from "@/features/connectors/connectPanes";

/** The GitHub entry's id among the Connector entries (`connectorEntries.ts`). */
export const GITHUB_CONNECTOR_ENTRY_ID = "github";

let registered = false;

/**
 * Registers what the GitHub Connector draws and adds to the Scene: its pane in the Connector
 * library (connect, pick a repository, fetch again) and "Load commits" on a pull request. Once per
 * page load, from the Scene's boot (`bootScene`): the pane is only drawn in the Scene's Datasets
 * drawer, so a page with no Scene (the Connectors page, #201) loads none of it.
 */
export const registerGithubConnector = (): void => {
  if (registered) return;
  registered = true;
  registerConnectPane(GITHUB_CONNECTOR_ENTRY_ID, GithubConnectPane);
  registerImportedNodeAction(loadCommitsAction);
};
