// packages/obsidian-e2e/specs/messages.mjs
// The app's own messages in Semantra's pane, as more than one spec file waits for them.
import { $, browser } from "@wdio/globals";

/** Long enough for Similar's model, about 135 MB, to come in. */
export const MESSAGES_GONE = 240_000;

/**
 * No message on screen, twice in a row. The local edition fetches Similar's model in each fresh Obsidian: its message
 * lies over the bottom of a narrow pane meanwhile, and the graph is arranged anew once it is ready.
 */
export const messagesGone = async () => {
  let quiet = 0;
  await browser.waitUntil(async () => (quiet = (await $(".semantra-root [data-sonner-toast]").isExisting()) ? 0 : quiet + 1) >= 2, {
    timeout: MESSAGES_GONE,
    interval: 1_000,
    timeoutMsg: "A message stayed on screen.",
  });
};
