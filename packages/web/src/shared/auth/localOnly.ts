/**
 * The public Obsidian plugin is local only (ticket 292): no Account, no sign-in, no cloud Save, no
 * Share and no Open in Semantra. A build-time constant, so the bundler drops all of that code from
 * the plugin's app, not just its buttons. Only `vite.plugin.config.mts --mode public` sets it; the
 * web app and the plugin's local edition never do, and keep their Account, Save and Share.
 */
export const isLocalOnly = import.meta.env.VITE_LOCAL_ONLY === "true";
