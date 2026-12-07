import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { AppRoot } from "./app/AppRoot";
import { bootScene, bootsWithoutScene } from "./app/sceneBoot";

import { isStaticMode, mockApiEnabled } from "@/shared/config/staticMode";
import { installStaleBuildRecovery } from "@/shared/lib/staleBuild";
import { LoadingState } from "@/shared/ui/LoadingState";
// Light and dark (#131): create the theme store at boot, so every route (not only
// the scene) follows a live OS switch. index.html set the first theme before paint.
import "@/shared/lib/theme/themeStore";
import "./fonts.css";
import "./index.css";

const startMocks = async () => {
  // See `mockApiEnabled` (shared/config/staticMode.ts) for why this is narrower
  // than `isStaticMode`: a normal dev run — including `dev:all` with
  // VITE_STATIC=true set locally — has a real backend and must keep using it.
  if (!mockApiEnabled) return;
  // No service worker (F21 — unavailable on an insecure origin, e.g. a LAN http
  // address, which broke the demo there). `serverFetch` answers /api/v1 from the
  // MSW handlers in-process on every origin; this just warms that module ahead of
  // the app mounting, so the first request doesn't pay for the dynamic import.
  await import("@/shared/api/mock/staticFetch");
};

/**
 * DX26 — paint before MSW. First render must NOT block on warming the mock
 * module + persistence hydration (together hundreds of ms on a cold static-
 * demo load, during which the page is a blank white screen). This shell paints
 * immediately; the real app tree — the thing that actually fires mocked API
 * requests — only mounts once {@link startMocks} has resolved. (Even if it
 * raced ahead, `serverFetch` would still route correctly — the warm-up is
 * purely so the first request doesn't pay for the dynamic import itself.)
 */
const BootSplash = () => (
  <div className="flex h-screen w-screen items-center justify-center bg-slate-950">
    <LoadingState message="Loading…" />
  </div>
);

/**
 * App-level "Start fresh" escape hatch. Dynamically imports the persistence
 * module so the heavy scene/workspace store graph it reaches stays OUT of the
 * synchronous entry chunk (DX25/DX26) — it's only pulled when a crash fallback
 * is actually shown and the user clicks the button.
 */
const resetStaticWorkspace = () => {
  void import("@/features/scene/persistence/staticWorkspacePersistence").then(
    ({ resetStaticWorkspaceAndReload }) => resetStaticWorkspaceAndReload(),
  );
};

const BrowserRoutes = ({ children }: { children: React.ReactNode }) => (
  <BrowserRouter basename={import.meta.env.BASE_URL} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    {children}
  </BrowserRouter>
);

const App = () => <AppRoot Router={BrowserRoutes} onReset={isStaticMode ? resetStaticWorkspace : undefined} />;

// A tab opened before a deploy (or a watcher rebuild) 404s on its next lazy chunk;
// reload it onto the new build instead of leaving the error screen. Installed before
// `bootstrap`, whose dynamic imports would otherwise leave the boot splash up forever.
installStaleBuildRecovery();

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

// Paint the boot shell synchronously — no `await` between module eval and the
// first render.
root.render(
  <React.StrictMode>
    <BootSplash />
  </React.StrictMode>,
);

const bootstrap = async () => {
  await startMocks();
  // DX25 — connector registration and workspace-persistence hydration statically
  // reach the scene stores, which transitively import three.js / R3F.
  // Importing them dynamically (`bootScene`, rather than at module top) keeps that
  // heavy graph OUT of the synchronous entry chunk: it loads during the boot splash,
  // after first paint, and is reused by the lazy `SceneRoute` chunk. It still
  // resolves before `<App/>` mounts, so ordering is unchanged. A boot onto a page
  // that needs no Scene (Settings, #178) skips it, and loads none of the Scene's
  // code; `AppLayout` runs it before a Scene route's layer loads.
  if (!bootsWithoutScene(window.location.pathname)) await bootScene();
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
};

void bootstrap();
