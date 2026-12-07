// packages/obsidian-plugin/src/host/edition.ts
import type { Plugin } from "obsidian";

import { handleSemantraUri } from "./protocol";

/** What the public edition's command and address do, handed in by `installSemantra`. */
export interface EditionHooks {
  /** Show the Semantra pane, opening it when there is none. */
  reveal(): Promise<void>;
  /** Hand a sign-in code to the app (the host keeps it while the app is not listening). */
  emitAuthReturn(code: string): void;
  /** Ask the app to save the Scene and open it in the browser. */
  emitOpenInSemantra(): void;
  /** Show this note in the Scene; only called with a path `isNote` accepted. */
  showNote(path: string): void;
  isNote(path: string): boolean;
  /** Run work no one awaits, logging a failure. */
  fire(work: Promise<unknown>): void;
}

/**
 * The public edition adds Open in Semantra and the `obsidian://semantra` address (ticket 012); the
 * local one registers neither, so both can be installed side by side without fighting over the
 * address. Imports Obsidian's types only, so the gating is tested without Obsidian.
 */
export const registerEdition = (
  plugin: Pick<Plugin, "addCommand" | "registerObsidianProtocolHandler">,
  edition: "local" | "public" | undefined,
  hooks: EditionHooks,
): void => {
  if (edition !== "public") return;
  plugin.addCommand({
    id: "open-in-semantra",
    name: "Open in Semantra",
    callback: () =>
      hooks.fire(
        (async () => {
          await hooks.reveal();
          hooks.emitOpenInSemantra();
        })(),
      ),
  });
  // do=auth opens the pane first, so the app is mounted to take the code; the host keeps it if not
  // (F6). do=show goes the way the other Show commands do (the pane first, then the app's own wait
  // and latest-wins), and only for a note the vault has: an address never names a file outside it.
  plugin.registerObsidianProtocolHandler("semantra", (params) =>
    handleSemantraUri(params, {
      emitAuthReturn: (code) => hooks.fire(hooks.reveal().finally(() => hooks.emitAuthReturn(code))),
      showNote: hooks.showNote,
      isNote: hooks.isNote,
    }),
  );
};
