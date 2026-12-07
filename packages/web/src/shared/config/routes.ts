import { isEmbedded } from "@/shared/host/currentHost";

/**
 * The app's routes, in one place (#178; audit R7 in `docs/research/ui-audit.md`). The router, the
 * scene-route matcher and every in-app link take their paths from here rather than spelling them
 * out. Paths are router-relative: `BrowserRouter`'s basename adds `BASE_URL` (`/semantic-graph/` on
 * the GitHub Pages build, `/` everywhere else).
 */
/** Where every Dataset's page lives (#205): its id after it, then its part. */
const DATASET_PAGES = "/workspace/datasets";

/** Where every Connector's page lives (#201): its id after it. */
const CONNECTOR_PAGES = "/connectors";

export const ROUTES = {
  root: "/",
  login: "/login",
  /** The browser Workspace. */
  scene: "/scene",
  /** A share link's copy of a Scene. */
  sharedScene: "/shared/:slug",
  /** A Workspace saved to the Account (#219). Links are built by `savedWorkspacePath`. */
  savedWorkspace: "/w/:id",
  /** The Account's saved Workspaces (#219). */
  workspaces: "/workspaces",
  /** Open to everyone (#160 ruling 12): the theme, and later more. */
  settings: "/settings",
  /** The Workspace overview (#204): every Dataset in the Scene, what read it, and what it can do. */
  workspace: "/workspace",
  /**
   * A Dataset's page (#205): its Records at the bare address, its Files and its Mapping after it.
   * Links are built by `datasetPageHref` (`features/workspace-pages/datasetPage.ts`).
   */
  datasetPage: `${DATASET_PAGES}/:id/:part?`,
  /** The Connectors page (#201): every Connector as a card whose face is its Blueprint, public. */
  connectors: CONNECTOR_PAGES,
  /**
   * One Connector's page (#201), where a published community connector will live too. Links are
   * built by `connectorPagePath`.
   */
  connectorPage: `${CONNECTOR_PAGES}/:id`,
  /** Where GitHub returns after the GitHub App is authorized or installed: one of the App's callback URLs. */
  connectGithub: "/connect/github",
} as const;

/**
 * The routes that render the Scene. `AppShell` keeps the Scene alive behind every other page once
 * one of these has opened; `isSceneRoutePath` matches against this list.
 */
export const SCENE_ROUTES: readonly string[] = [ROUTES.scene, ROUTES.sharedScene, ROUTES.savedWorkspace];

/** The router path of a share link. */
export const sharedScenePath = (slug: string): string => `/shared/${slug}`;

/** The router path of a saved Workspace (#219). */
export const savedWorkspacePath = (id: string): string => `/w/${encodeURIComponent(id)}`;

/**
 * The router path of a Dataset's page, on a part that has a segment of its own (`files`,
 * `mapping`) or at its bare address (Records). The id is encoded, so any id makes one segment.
 * Links are built by `datasetPageHref`, which adds a table and a search.
 */
export const datasetPagePath = (id: string, part?: string): string =>
  `${DATASET_PAGES}/${encodeURIComponent(id)}${part ? `/${part}` : ""}`;

/** The router path of one Connector's page (#201). The id is encoded, so any id makes one segment. */
export const connectorPagePath = (id: string): string => `${CONNECTOR_PAGES}/${encodeURIComponent(id)}`;

/**
 * A full URL for a router path, with this deploy's origin and base path: what a share link (and
 * later a sign-in or checkout return address) must be, since it leaves the app.
 */
export const absoluteAppUrl = (path: string): string =>
  `${window.location.origin}${import.meta.env.BASE_URL}${path.replace(/^\/+/, "")}`;

/**
 * The hosted site (Render's `semantic-graph` service, `render.yaml`). A page inside Obsidian has
 * `app://obsidian.md` for its origin, which no browser can open, so what leaves the app from there
 * (Open in Semantra, a share link, the sign-in's return page) points here (plugin spec §13).
 */
export const HOSTED_APP_ORIGIN = "https://graph.drevolan.com";

/** A full URL on the hosted site for a router path (its base path is `/`). */
export const hostedAppUrl = (path: string): string => `${HOSTED_APP_ORIGIN}/${path.replace(/^\/+/, "")}`;

/** A full URL for a router path that someone else opens: this deploy's in a tab, the hosted site's when embedded. */
export const linkOutOfApp = (path: string): string => (isEmbedded() ? hostedAppUrl(path) : absoluteAppUrl(path));
