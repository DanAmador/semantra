// packages/obsidian-plugin/src/bundled/main.ts
// eslint-disable-next-line import/no-unresolved -- esbuild aliases it to the app library (src/app.d.ts)
import { mountSemantra } from "@semantra/app";
import { getAllTags, Keymap, normalizePath, Notice, parseLinktext, Plugin } from "obsidian";

import { installSemantra } from "../host/plugin";

/**
 * The one entry of both editions (plugin spec §1, R1): the whole app inside main.js, mounted natively.
 * `__SEMANTRA_EDITION__` says which app library and manifest esbuild put beside it.
 */
export default class SemantraPlugin extends Plugin {
  async onload(): Promise<void> {
    try {
      await installSemantra(
        this,
        {
          getAllTags,
          parseLinktext,
          normalizePath,
          isModEvent: (event) => Keymap.isModEvent(event),
          // Obsidian hands a _blank window to the system browser (unverified here; the owner checks it at Task 34).
          openUrl: (url) => void window.open(url, "_blank"),
        },
        mountSemantra,
        { edition: __SEMANTRA_EDITION__, similarPins: __SEMANTRA_SIMILAR__ },
      );
    } catch (error) {
      // Obsidian marks the plugin failed on a rejected onload; the person is told why, and the console has the cause.
      console.error("Semantra could not start.", error);
      new Notice("Semantra could not start. The developer console has the reason.");
      throw error;
    }
  }
}
