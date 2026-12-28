import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { isSceneRoutePath } from "./sceneRoutePath";

import { useStrayFileDropGuard } from "@/features/datasets/model/useWindowFileDrop";
import {
  markStaticWorkspaceHealthy,
  startStaticWorkspaceAutosave,
} from "@/features/scene/persistence/staticWorkspacePersistence";
import { PersistentSceneShell } from "@/features/scene/PersistentSceneShell";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { publishSceneShown } from "@/features/shell/workbench/focusInScene";
import type { AppOutletContext } from "@/features/shell/workbench/sceneBehind";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { ROUTES } from "@/shared/config/routes";
import { isEmbedded } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import { ConfirmDialog } from "@/shared/ui/askToConfirm";
import { Toaster } from "@/shared/ui/primitives/sonner";
import { TooltipProvider } from "@/shared/ui/primitives/tooltip";

/**
 * A layer that is out of sight is out of reach too: `inert` takes it out of the tab order and the
 * accessibility tree, so Tab on the Settings page never lands on a button of the hidden Scene.
 * React 18 does not know the attribute, so it goes on as a plain one.
 */
const inertWhen = (hidden: boolean) => (hidden ? { inert: "" } : {});

/**
 * Open in Semantra's sign-in (plugin spec §13): embedded only, so a tab never loads its code, and
 * never in the local-only public plugin (ticket 292), whose file does not carry it at all.
 */
const OpenInSemantraDialog = isLocalOnly
  ? null
  : lazy(() =>
      import("@/features/host-vault/ui/OpenInSemantraDialog").then((module) => ({ default: module.OpenInSemantraDialog })),
    );

/**
 * The Scene family's layout: the page outlet and the persistent Scene layer, crossfaded so the
 * Scene stays mounted behind any page. `AppLayout` switches to it once a Scene route has opened;
 * until then a page renders without it and none of the Scene's code loads (#178). There is no app
 * sidebar (#177): the Scene's top-left card and its Datasets drawer replaced it, with /sources and
 * the dashboard (#147 ruling 7).
 */
export const AppShell = () => {
  const location = useLocation();

  // Proves this boot healthy from the layout every Scene route renders, so a boot that never
  // reaches the canvas doesn't leave the crash-loop sentinel armed; and starts the browser
  // Workspace's autosave now that there is a Scene to save (never from a page opened on its own,
  // whose empty Workspace would overwrite the saved one). Both no-ops outside static mode.
  useEffect(() => {
    markStaticWorkspaceHealthy();
    startStaticWorkspaceAutosave();
  }, []);

  const { sceneVisible, sceneOpen, showScene, hideScene } = useSceneSessionStore();

  // Mirrors the router's scene routes into the session store. This MUST use the
  // route predicate rather than `pathname === "/scene"`: `/shared/:slug` renders
  // the same <SceneRoute/>, so the literal check hid the scene shell the shared
  // route had just shown — and since this effect also depends on `sceneVisible`,
  // it re-fired and re-hid it on every attempt. See `isSceneRoutePath`.
  useEffect(() => {
    if (isSceneRoutePath(location.pathname)) {
      if (!sceneVisible && sceneOpen) {
        showScene();
      }
    } else {
      if (sceneVisible) {
        hideScene();
      }
    }
  }, [location.pathname, sceneVisible, sceneOpen, showScene, hideScene]);

  // Says "Scene shown" once the commit that lifts the page's `inert` is in, so a way back that waits
  // for the Scene (focus, a drawer, a panel) wakes on that and not on a timer. Released on unmount.
  useEffect(() => {
    publishSceneShown(sceneVisible);
    return () => publishSceneShown(true);
  }, [sceneVisible]);

  // The Scene route last shown, so a page's ways back return to it: a shared Scene's own address,
  // not /scene (#204). Kept while rendering, as the page reads it in the same pass.
  const [lastScenePath, setLastScenePath] = useState<string>(ROUTES.scene);
  const here = `${location.pathname}${location.search}`;
  if (isSceneRoutePath(location.pathname) && here !== lastScenePath) setLastScenePath(here);

  // While the Scene is parked behind a page its own drop target is off, so a file let go beside
  // a page's drop zone (or on a page with none, as Settings) must not open in the browser and
  // take the unsaved Workspace with it (#204).
  useStrayFileDropGuard(sceneOpen && !sceneVisible);

  const outletContext: AppOutletContext = { sceneOpen, scenePath: sceneOpen ? lastScenePath : ROUTES.scene };

  // Every page scrolls in the one layer: another page, or another part of one (a Dataset's Files
  // after its Records, #205), starts at its top, not where the page before it was left. A change
  // of the address's query alone (a table, a search) keeps the place.
  const pageLayer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (pageLayer.current) pageLayer.current.scrollTop = 0;
  }, [location.pathname]);

  return (
    <TooltipProvider delayDuration={200}>
      {/* The visible height (dvh), not 100vh: on iOS 100vh is the height with Safari's bars
          collapsed, which runs past the screen while they show. Embedded, the app fills its element.
          Not `cn`: tailwind-merge would drop the 100vh fallback that comes before dvh. */}
      <div
        className={
          isEmbedded()
            ? "flex h-full w-full flex-col bg-slate-950 text-slate-100"
            : "flex h-screen h-dvh flex-col bg-slate-950 text-slate-100"
        }
      >
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {/* A page brings its own landmarks (the Workbench's header, main and footer). */}
          <div
            ref={pageLayer}
            data-page-layer=""
            className={cn(
              "absolute inset-0 overflow-auto transition-opacity duration-150",
              sceneVisible ? "pointer-events-none opacity-0" : "pointer-events-auto opacity-100",
            )}
            aria-hidden={sceneVisible}
            {...inertWhen(sceneVisible)}
          >
            <Outlet context={outletContext} />
          </div>

          {sceneOpen && (
            <main
              className={cn(
                "absolute inset-0 transition-opacity duration-150",
                sceneVisible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0 [&_*]:!pointer-events-none",
              )}
              aria-hidden={!sceneVisible}
              {...inertWhen(!sceneVisible)}
            >
              <PersistentSceneShell />
            </main>
          )}
        </div>
      </div>
      <Toaster />
      <ConfirmDialog />
      {OpenInSemantraDialog && isEmbedded() ? (
        <Suspense fallback={null}>
          <OpenInSemantraDialog />
        </Suspense>
      ) : null}
    </TooltipProvider>
  );
};
