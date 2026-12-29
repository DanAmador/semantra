import { matchPath } from "react-router-dom";

import { loadPrivateConnectorPacks } from "@/features/private-connectors/loadPrivateConnectorPacks";
import { askOffered } from "@/features/query-planner/askOffered";
import { ROUTES } from "@/shared/config/routes";

/**
 * Pages that open on their own, with no Scene behind them (#178). A boot onto one of these leaves
 * the Scene's boot work (`bootScene`) until a Scene route opens, so the page downloads none of the
 * Scene's code. Pricing, the legal pages and sign-in join as they land.
 *
 * The Workspace overview is one (#204), and so is a Dataset's page (#205): opened on its own each
 * has no Scene to read, says "Nothing is open" and offers the way to the Scene, which boots it.
 * Each reads the Scene's stores only once one is alive behind it, and loads that part of itself then.
 */
const PAGES_WITHOUT_SCENE: readonly string[] = [
  ROUTES.settings,
  ROUTES.workspace,
  ROUTES.datasetPage,
  // The Connectors page and each Connector's page (#201): public, and nothing on them needs a Scene.
  ROUTES.connectors,
  ROUTES.connectorPage,
];

/**
 * Does a boot at this browser path open a page that needs no Scene? `pathname` is the full path,
 * the deploy's base path (`BASE_URL`) included, since this runs before the router exists.
 */
export const bootsWithoutScene = (pathname: string, base: string = import.meta.env.BASE_URL): boolean => {
  const trimmedBase = base.replace(/\/+$/, "");
  const routerPath =
    trimmedBase && pathname.startsWith(trimmedBase) ? pathname.slice(trimmedBase.length) || "/" : pathname;
  return PAGES_WITHOUT_SCENE.some((pattern) => matchPath(pattern, routerPath) !== null);
};

let sceneBoot: Promise<void> | null = null;

/**
 * The Scene's boot work, once per page load: register the connectors and the official Connectors'
 * own UI (GitHub's library pane and node action, Obsidian's and TrustGraph's panes), load the
 * private Connectors this build includes (#192; none in a public build, where it loads nothing),
 * load the Ready mappings the user saved (#145), and restore or keep the browser Workspace (static
 * demo).
 * All of them reach the Scene's stores, and through them three.js, so they are dynamic imports
 * (DX25): they load after first paint, never in the entry chunk.
 *
 * `main.tsx` runs it before the app mounts, as it always has, unless the boot opens a page that
 * needs no Scene; then `AppLayout` runs it before it loads the Scene's layer, when a Scene route
 * first opens. A failure is not kept, so the next attempt tries again.
 *
 * An embedded mount (`embed/mountSemantra.tsx`) passes `restoreWorkspace: false`: the boot is the
 * same, but no browser Workspace is restored. The options of the first call win, since the boot
 * runs once per page load.
 */
export const bootScene = (options: { restoreWorkspace?: boolean } = {}): Promise<void> => {
  sceneBoot ??= (async () => {
    await import("@/entities/query/lib/connectors"); // Boot-time connector registration (WS-N C-4)
    // The official Connectors' own UI: GitHub's pane in the Connector library, and its node action;
    // Obsidian's pane; TrustGraph's pane.
    const { registerGithubConnector } = await import("@/features/github-connector/registerGithubConnector");
    registerGithubConnector();
    const { registerObsidianConnector } = await import("@/features/obsidian-connector/registerObsidianConnector");
    registerObsidianConnector();
    const { registerTrustGraphConnector } = await import("@/features/trustgraph-connector/registerTrustGraphConnector");
    registerTrustGraphConnector();
    // A build with no server has nothing to ask, and shows no trace of it.
    if (askOffered) {
      const { registerAskPanel } = await import("@/features/query-planner/registerAskPanel");
      registerAskPanel();
    }
    // Before the Workspace is restored: a private Connector's panel and Ready mapping are there
    // by the time a saved Scene or a drop asks for them.
    await loadPrivateConnectorPacks();
    const { loadSavedMappings } = await import("@/entities/query/lib/importedConnector/savedMappings");
    await loadSavedMappings();
    // An embedded Scene starts fresh every time (plugin spec R7): the browser Workspace lives in
    // storage every vault of an Obsidian install shares.
    if (options.restoreWorkspace === false) return;
    const { initStaticWorkspacePersistence } = await import(
      "@/features/scene/persistence/staticWorkspacePersistence"
    );
    await initStaticWorkspacePersistence();
  })().catch((error: unknown) => {
    sceneBoot = null;
    throw error;
  });
  return sceneBoot;
};
