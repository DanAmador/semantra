// packages/obsidian-plugin/src/host/similarSetup.ts
import { Notice, type App } from "obsidian";

import { HOST_EMBED_FILES } from "../../../web/src/entities/query/lib/importedConnector/hostEmbed";
import { sendRequest } from "../../../web/src/shared/api/network";

import type { SemantraSettings } from "./settings";
import { SIMILAR_NOTICES } from "./similarCopy";
import { createSimilarFiles, sha256Hex, type SimilarFiles, type SimilarPins } from "./similarFiles";
import { askToDownloadSimilar } from "./similarPrompt";
import { cacheStore, forgetModel } from "./similarStore";

/** What the settings tab does with Similar (public edition only). */
export interface SimilarControls {
  status: SimilarFiles["status"];
  /** Fetch the files now, with a notice that follows the download. */
  turnOn(): Promise<void>;
  turnOff(): void;
  /** Remove the downloaded files and the model's, so they take no room. */
  remove(): Promise<void>;
}


/**
 * Similar for the public edition (ticket 037), wired to Obsidian: the Cache API store, the network's
 * `fetch` (the pins' hosts send CORS headers for this window), the one question as a dialog, and the
 * answer kept in the plugin's settings. `onFetched` hears a download the person asked for in settings,
 * so an open Semantra pane tries its notes again at once.
 */
export const createPublicSimilar = (options: {
  app: App;
  pins: SimilarPins;
  /** The Worker bundled in main.js (ticket 294), served by its name the app asks for. */
  worker?: string | null;
  settings: Pick<SemantraSettings, "similar">;
  save: (next: Partial<SemantraSettings>) => Promise<void>;
  onFetched: () => void;
}): { files: SimilarFiles; controls: SimilarControls } => {
  const { app, pins, worker, settings, save, onFetched } = options;
  const files = createSimilarFiles({
    pins,
    bundled: worker ? { [HOST_EMBED_FILES.script]: worker } : {},
    store: cacheStore(caches),
    fetch: (url) => sendRequest(url, { credentials: "omit", referrerPolicy: "no-referrer" }),
    sha256: sha256Hex,
    mode: {
      get: () => settings.similar,
      set: (mode) => void save({ similar: mode }),
    },
    // A no is not announced: the question itself says where to turn Similar on.
    ask: ({ megabytes }) => askToDownloadSimilar(app, megabytes),
  });

  const controls: SimilarControls = {
    status: files.status,
    turnOn: async () => {
      const notice = new Notice(SIMILAR_NOTICES.starting, 0);
      let shown = -1;
      try {
        await files.turnOn((loaded, total) => {
          const percent = Math.min(99, Math.floor((loaded / Math.max(1, total)) * 100));
          if (percent === shown) return;
          shown = percent;
          notice.setMessage(SIMILAR_NOTICES.downloading(Math.max(1, Math.round(total / 1_000_000)), percent));
        });
        notice.hide();
        new Notice(SIMILAR_NOTICES.done);
        onFetched();
      } catch (error) {
        notice.hide();
        new Notice(error instanceof Error ? SIMILAR_NOTICES.failed(error.message) : "Similar could not download its runtime.");
      }
    },
    turnOff: () => files.turnOff(),
    remove: async () => {
      await files.remove();
      await forgetModel(caches).catch((error) => console.warn("Semantra: the model's files could not be removed.", error));
      new Notice(SIMILAR_NOTICES.removed);
    },
  };
  return { files, controls };
};
