// packages/obsidian-plugin/src/host/edition.ts
import type { Plugin } from "obsidian";

import { handleSemantraUri } from "./protocol";

/** What the public edition's address does, handed in by `installSemantra`. */
export interface EditionHooks {
  /** Show this note in the Scene; only called with a path `isNote` accepted. */
  showNote(path: string): void;
  isNote(path: string): boolean;
}

/**
 * The public edition adds the `obsidian://semantra?do=show` address (ticket 012); the local one does
 * not, so both can be installed side by side without fighting over it. The public edition is local
 * only (ticket 292): no Open in Semantra command and no sign-in return on the address. Imports
 * Obsidian's types only, so the gating is tested without Obsidian.
 */
export const registerEdition = (
  plugin: Pick<Plugin, "registerObsidianProtocolHandler">,
  edition: "local" | "public" | undefined,
  hooks: EditionHooks,
): void => {
  if (edition !== "public") return;
  // do=show goes the way the other Show commands do (the pane first, then the app's own wait and
  // latest-wins), and only for a note the vault has: an address never names a file outside it.
  plugin.registerObsidianProtocolHandler("semantra", (params) => handleSemantraUri(params, hooks));
};
