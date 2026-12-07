import { embedNotice } from "./embedNotice";
import { hostEmbedRunner, type EmbedRunner } from "./hostEmbedRunner";

import { getHost } from "@/shared/host/currentHost";

/**
 * The embed Worker's runner, the first time anything embeds (`meaning.ts`, `vaultEmbedding.ts`).
 * - A build without Similar (`__SEMANTRA_MEANING__` false) never loads one.
 * - An embedded build (the Obsidian plugin), or any host that keeps the files, reads the Worker from
 *   the host (ticket 022): main.js does not carry the model's library.
 * - The tab imports `embedRunner`, whose inline Worker carries it.
 * Both checks on the build constants come first, so the bundler drops each branch a build cannot take.
 * A host that cannot offer Similar says so on the start notice (`embedNotice.ts`), so no caller's
 * swallowed rejection leaves the person with nothing; a build without Similar says nothing, as it is
 * no failure.
 */
export const loadEmbedRunner = async (): Promise<EmbedRunner> => {
  if (!__SEMANTRA_MEANING__) throw new Error("Similar is not in this build.");
  const host = getHost();
  try {
    return __SEMANTRA_EMBEDDED__ || host.readAsset ? hostEmbedRunner(host) : (await import("./embedRunner")).embedRunner;
  } catch (error) {
    embedNotice.unavailable(error);
    throw error;
  }
};
