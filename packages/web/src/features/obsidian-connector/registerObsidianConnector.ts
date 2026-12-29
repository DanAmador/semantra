import { closeOpenedFilesWithTheirFolder, forgetVaultsWhenRemoved } from "./obsidianDataset";
import { haveVaultTexts, openFileNode, readNoteText } from "./openFileNode";
import { ObsidianConnectPane } from "./ui/ObsidianConnectPane";

import { registerFileOpener, registerNoteReader, registerNoteTexts } from "@/entities/query/lib/importedConnector/fileNodes";
import { registerConnectPane } from "@/features/connectors/connectPanes";

/**
 * The Obsidian entry's id among the Connector entries (`connectorEntries.ts`): the one place this
 * feature names it, as `GITHUB_CONNECTOR_ENTRY_ID` is GitHub's.
 */
export const OBSIDIAN_CONNECTOR_ENTRY_ID = "obsidian";

let registered = false;

/**
 * Registers the Obsidian pane in the Connector library, so the entry's row draws it instead of
 * "It cannot be connected here." Once per page load, from the Scene's boot (`bootScene`): the pane
 * is only drawn in the Scene's Datasets drawer, so a page with no Scene loads none of it, the embed
 * path and the vault reader included. It also starts forgetting the folder of a vault Dataset that
 * is removed (`forgetVaultsWhenRemoved`), opens a file of a folder's Dataset under its file node
 * when Expand asks (`openFileNode`), and closes such a file with its folder (`closeOpenedFilesWithTheirFolder`). The vault has no Panel of its own: Obsidian's side views
 * show its properties and canvases (spec R30).
 */
export const registerObsidianConnector = (): void => {
  if (registered) return;
  registered = true;
  registerConnectPane(OBSIDIAN_CONNECTOR_ENTRY_ID, ObsidianConnectPane);
  forgetVaultsWhenRemoved();
  registerFileOpener(openFileNode);
  registerNoteReader(readNoteText);
  registerNoteTexts(haveVaultTexts);
  closeOpenedFilesWithTheirFolder();
};
