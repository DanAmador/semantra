// packages/web/scripts/localOnlyMarkers.mjs: what the public Obsidian edition may never carry (ticket 292).
//
// The public edition is local only: no sign-in, no cloud Save, no Share, no Open in Semantra, and no
// Supabase address or key. Both gates on it read this one list: `checkPluginBundle.mjs --public` on the
// app build (dist-plugin-public) and the plugin's `checkDist.mjs public` on what the store receives
// (dist/public/main.js). The words are whole phrases from the app's own copy, never bare "Save" or
// "Share": the mapping dialog saves locally and the split view shares margins.

/** Each entry: a pattern, and what its presence means. */
export const LOCAL_ONLY_MARKERS = [
  [/https:\/\/[a-z0-9-]+\.supabase\.(co|in)\b/, "a Supabase project address"],
  [/sb_publishable_/, "a Supabase publishable key"],
  [/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\./, "a signed token (a Supabase anon key has this shape)"],
  [/GoTrueClient|signInWithOAuth|exchangeCodeForSession/, "Supabase's sign-in code"],
  [/obsidian-return\.html/, "the sign-in return page"],
  [/Sign in|Sign out/, "sign-in wording"],
  [/Save this Workspace|Save Workspace|saved to your Account|Sign in to save/, "cloud Save wording"],
  [/Share link|Share a link/, "Share wording"],
  [/Open in Semantra/, "Open in Semantra"],
  // Similar's worker comes from jsDelivr (ticket 293): the plugin never contacts our own server.
  [/graph\.drevolan\.com/, "our hosted site's address (the plugin never contacts our server)"],
];

/** What `text` carries that a local-only build must not: one line per marker found, empty when clean. */
export function localOnlyLeaks(text) {
  return LOCAL_ONLY_MARKERS.filter(([pattern]) => pattern.test(text)).map(([pattern, what]) => `${what} (${text.match(pattern)[0].slice(0, 60)})`);
}
