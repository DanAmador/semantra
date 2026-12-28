import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";

const COOKIE_STORE = /[\\/]msw[\\/]lib[\\/]core[\\/]utils[\\/]cookieStore\.mjs$/;
const WIKIDATA = "\0semantra-wikidata";

/**
 * Libraries the plugin's one file would carry for nothing (the store's 5 MB line, store-review 348):
 *
 * - `camera-controls` twice. The camera on screen is always drei's copy (2.x); our own import (3.x) only
 *   reads its table of actions, so in this build it reads drei's.
 * - Floating UI twice: the tour's and the menus' copies are patch releases apart, and both read the newer.
 * - The Wikidata library whole. It hands over all its helpers in one object, so nothing unused drops out;
 *   here the object has the four functions the app calls. A fifth needs a line in `wikidata` below.
 * - msw's cookie jar, with its list of every web domain (150 kB). msw answers the API inside the page
 *   here and no handler reads or sets a cookie; the jar also kept a line in Obsidian's localStorage.
 */
export const oneCopy = (): Plugin => {
  const drei = createRequire(createRequire(import.meta.url).resolve("@react-three/drei"));
  const cameraControls = join(dirname(drei.resolve("camera-controls")), "camera-controls.module.js");
  /** The newer copies, as the tour's library resolves them; each needs the next, down to `utils`. */
  const floating = new Map<string, string>();
  let from = createRequire(import.meta.url).resolve("react-joyride");
  for (const name of ["react-dom", "dom", "core", "utils"]) {
    const main = createRequire(from).resolve(`@floating-ui/${name}`);
    floating.set(`@floating-ui/${name}`, join(dirname(main), `floating-ui.${name}.mjs`));
    from = main;
  }
  const sdk = realpathSync(fileURLToPath(new URL("../node_modules/wikibase-sdk/dist/src", import.meta.url)));
  const part = (path: string) => JSON.stringify(join(sdk, path));
  const wikidata = `
import { buildUrlFactory } from ${part("utils/build_url.js")};
import { getEntitiesFactory } from ${part("queries/get_entities.js")};
import { searchEntitiesFactory } from ${part("queries/search_entities.js")};
import { sparqlQueryFactory } from ${part("queries/sparql_query.js")};
import { simplifySparqlResults } from ${part("helpers/simplify_sparql_results.js")};
const buildUrl = buildUrlFactory("https://www.wikidata.org/w/api.php");
export default {
  getEntities: getEntitiesFactory(buildUrl),
  searchEntities: searchEntitiesFactory(buildUrl),
  sparqlQuery: sparqlQueryFactory("https://query.wikidata.org/sparql"),
  simplify: { sparqlResults: simplifySparqlResults },
};`;
  let emptied = false;
  return {
    name: "semantra-plugin-one-copy",
    enforce: "pre",
    resolveId: (source) => {
      if (source === "camera-controls") return cameraControls;
      return source === "wikibase-sdk/wikidata.org" ? WIKIDATA : (floating.get(source) ?? null);
    },
    load(id) {
      if (id === WIKIDATA) return wikidata;
      if (!COOKIE_STORE.test(id)) return null;
      emptied = true;
      return "export const cookieStore = { getCookies: () => [], setCookie: async () => {} };";
    },
    buildEnd(error) {
      // An upgrade that moves the file must not bring the jar back unseen.
      if (!error && !emptied) this.error("msw's cookie store was not found: update scripts/oneCopy.ts.");
    },
  };
};
