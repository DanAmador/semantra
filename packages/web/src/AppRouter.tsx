import { lazy, Suspense, type ComponentType } from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";

import { AppLayout } from "@/app/AppLayout";
import { RequireAuth } from "@/app/RequireAuth";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { ROUTES } from "@/shared/config/routes";
import { getHost } from "@/shared/host/currentHost";
import { LoadingState } from "@/shared/ui/LoadingState";
import { PageError } from "@/shared/ui/PageError";
import { Button } from "@/shared/ui/primitives/button";

// DX25 — route-level code splitting. Each page (and the heavy scene/graph deps
// it drags in, such as R3F) lands in its own async chunk instead of the
// entry bundle, so first paint no longer waits on code the visitor may never
// reach. The layout (`AppLayout`) and the sign-in gate (`RequireAuth`) stay
// eager: both are tiny, and the layout loads the Scene's own layer lazily.
//
// Page exports are named, so `React.lazy` (which wants a `default`) gets this
// tiny adapter. `load` MUST stay a thunk with the literal `import()` inline —
// Vite keys chunk splitting on the static import string, so a shared helper may
// never take a path string. `key extends keyof M` also fails the build on a
// typo'd export name.
const lazyNamed = <M, K extends keyof M>(load: () => Promise<M>, key: K) =>
  lazy(() => load().then((m) => ({ default: m[key] as ComponentType<unknown> })));

// `/scene` is the browser's unsaved Workspace; it empties a Scene a Save moved to `/w/:id` (#219).
const ScratchSceneRoute = lazyNamed(() => import("@/features/scene/saved/ScratchSceneRoute"), "ScratchSceneRoute");
// The Account's routes (sign-in, saved Workspaces, share links) are null in the local-only public
// plugin (ticket 292): a constant, so its file carries none of their pages.
const SavedWorkspaceRoute = isLocalOnly
  ? null
  : lazyNamed(() => import("@/features/scene/saved/SavedWorkspaceRoute"), "SavedWorkspaceRoute");
// The Account's saved Workspaces (#219): a Workbench page, nothing of the Scene in it.
const WorkspacesPage = isLocalOnly
  ? null
  : lazyNamed(() => import("@/features/saved-workspaces/WorkspacesPage"), "WorkspacesPage");
const SharedSceneRoute = isLocalOnly
  ? null
  : lazyNamed(() => import("@/features/scene/sharing/SharedSceneRoute"), "SharedSceneRoute");
const LoginPage = isLocalOnly ? null : lazyNamed(() => import("@/pages/LoginPage"), "LoginPage");
// Where GitHub returns after the GitHub App is authorized or installed: like sign-in, outside the Scene.
const GithubCallbackPage = lazyNamed(
  () => import("@/features/github-connector/auth/GithubCallbackPage"),
  "GithubCallbackPage",
);
// A page of its own that never imports the Scene: landing on it downloads no canvas (#178).
const SettingsPage = lazyNamed(() => import("@/features/settings/SettingsPage"), "SettingsPage");
// The Workspace overview (#204): the page itself imports nothing of the Scene either, and loads
// the part that reads the Scene's stores only while a Scene is alive behind it.
const WorkspaceOverviewPage = lazyNamed(
  () => import("@/features/workspace-pages/WorkspaceOverviewPage"),
  "WorkspaceOverviewPage",
);
// A Dataset's page (#205): the same, a page module with nothing of the Scene in it.
const DatasetPageRoute = lazyNamed(() => import("@/features/workspace-pages/DatasetPageRoute"), "DatasetPageRoute");
// The Connectors page and each Connector's page (#201): public, and nothing in them loads the Scene.
const ConnectorsPage = lazyNamed(() => import("@/features/connectors-page/ConnectorsPage"), "ConnectorsPage");
const ConnectorPage = lazyNamed(() => import("@/features/connectors-page/ConnectorPage"), "ConnectorPage");
// Lazy too: it reads the scene stores, which must stay out of the entry chunk.
const SourceLinkRedirect = lazyNamed(() => import("@/app/SourceLinkRedirect"), "SourceLinkRedirect");

const RouteFallback = () => (
  <div className="flex h-full w-full items-center justify-center">
    <LoadingState message="Loading…" />
  </div>
);

/** The Settings page, but not in a host with settings of its own (Obsidian): those are the only ones. */
const SettingsRoute = () => (getHost().openSettings ? <Navigate replace to={ROUTES.scene} /> : <SettingsPage />);

/** An address nothing answers: said so on a Workbench page, with the way to the Scene. */
const NotFoundPage = () => (
  <Workbench title="Page not found" width="wide">
    <PageError
      title="There is nothing at this address."
      description="Check the address, or open the Scene."
      back={
        <Button asChild>
          <Link to={ROUTES.scene}>Open the Scene</Link>
        </Button>
      }
    />
  </Workbench>
);

export const AppRouter = () => {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path={ROUTES.root} element={<Navigate replace to={ROUTES.scene} />} />
        {LoginPage ? <Route path={ROUTES.login} element={<LoginPage />} /> : null}
        <Route path={ROUTES.connectGithub} element={<GithubCallbackPage />} />
        {/* One layout for every app route, and no session needed (#178): the Scene and Settings
            are public by design, not by static mode's stub session. */}
        <Route element={<AppLayout />}>
          <Route path={ROUTES.scene} element={<ScratchSceneRoute />} />
          {SharedSceneRoute ? <Route path={ROUTES.sharedScene} element={<SharedSceneRoute />} /> : null}
          <Route path={ROUTES.settings} element={<SettingsRoute />} />
          <Route path={ROUTES.workspace} element={<WorkspaceOverviewPage />} />
          <Route path={ROUTES.datasetPage} element={<DatasetPageRoute />} />
          <Route path={ROUTES.connectors} element={<ConnectorsPage />} />
          <Route path={ROUTES.connectorPage} element={<ConnectorPage />} />
          {/* The sign-in gate, without a layout of its own: saved Workspaces and the Account
              pages go under it (#167, #169). */}
          {SavedWorkspaceRoute && WorkspacesPage ? (
            <Route element={<RequireAuth />}>
              <Route path={ROUTES.savedWorkspace} element={<SavedWorkspaceRoute />} />
              <Route path={ROUTES.workspaces} element={<WorkspacesPage />} />
            </Route>
          ) : null}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        {/* Ontology Packs retired (#146), and the app sidebar, /sources and the dashboard with
            them (#177): an old bookmark opens the scene, whose Datasets drawer holds every
            Dataset and the Mappings that replaced the packs. */}
        <Route path="/ontology-packs" element={<Navigate replace to={ROUTES.scene} />} />
        <Route path="/dashboard" element={<Navigate replace to={ROUTES.scene} />} />
        <Route path="/sources" element={<Navigate replace to={ROUTES.scene} />} />
        <Route path="/sources/:sourceId" element={<SourceLinkRedirect />} />
      </Routes>
    </Suspense>
  );
};
