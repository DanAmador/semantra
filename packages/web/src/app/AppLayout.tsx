import { lazy, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { bootScene } from "./sceneBoot";
import { isSceneRoutePath } from "./sceneRoutePath";

import type { AppOutletContext } from "@/features/shell/workbench/sceneBehind";
import { useAuth } from "@/shared/auth/AuthProvider";
import { isEmbedded } from "@/shared/host/currentHost";
import { ConfirmDialog } from "@/shared/ui/askToConfirm";
import { LoadingState } from "@/shared/ui/LoadingState";
import { Toaster } from "@/shared/ui/primitives/sonner";
import { TooltipProvider } from "@/shared/ui/primitives/tooltip";

// Lazy: AppShell holds the persistent Scene layer, whose brain store and canvas pull in three.js
// and graphology. It resolves under the `AppRouter` <Suspense> boundary, after the Scene's boot
// work, which already ran before mount unless the visit began on a page with no Scene.
const AppShell = lazy(() =>
  bootScene()
    .then(() => import("./AppShell"))
    .then((m) => ({ default: m.AppShell })),
);

const NO_SCENE: AppOutletContext = { sceneOpen: false };

/**
 * The layout every app route shares (#178), public by design: nothing here asks for a session.
 * Routes that need an Account nest under `RequireAuth`, the sign-in gate, inside it.
 *
 * Until a Scene route has opened, a page renders on its own, with the toaster and tooltips every
 * page needs, and none of the Scene's code loads: a visitor who lands on Settings (and later
 * Pricing or a legal page) never downloads the canvas. From the first Scene route on, `AppShell`
 * takes over and keeps the Scene alive behind every page, so leaving it for Settings and coming
 * back returns to it as it was.
 *
 * It waits only for the app's request headers (`headersPending`: stub mode's first render, while
 * the static demo's guest session is made), so a Scene never mounts, and asks the server for
 * anything, before they are set, the same order the old gate kept. It never waits for Supabase to
 * say who is signed in (#218 review): an Account's session adds nothing to the app's requests, and
 * the account slot waits for it on its own.
 */
export const AppLayout = () => {
  const { headersPending } = useAuth();
  const { pathname } = useLocation();
  const onSceneRoute = isSceneRoutePath(pathname);
  const [sceneVisited, setSceneVisited] = useState(onSceneRoute);
  // Latched during render, not in an effect, so the first Scene route mounts straight into AppShell.
  if (onSceneRoute && !sceneVisited) setSceneVisited(true);

  if (headersPending) {
    return (
      <div
        className={
          isEmbedded()
            ? "flex h-full w-full items-center justify-center bg-slate-950"
            : "flex h-screen w-screen items-center justify-center bg-slate-950"
        }
      >
        <LoadingState message="Loading…" />
      </div>
    );
  }

  if (sceneVisited) return <AppShell />;

  return (
    <TooltipProvider delayDuration={200}>
      <Outlet context={NO_SCENE} />
      <Toaster />
      <ConfirmDialog />
    </TooltipProvider>
  );
};
