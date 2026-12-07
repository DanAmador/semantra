/**
 * Which router paths render the persistent scene shell.
 *
 * `AppShell` mirrors the router's scene routes into `sceneSessionStore` so the
 * shell's crossfade knows which layer to show. That mirror used to be a literal
 * `pathname === "/scene"`, which silently excluded `/shared/:slug` — the shared
 * route renders the very same `<SceneRoute/>`, so `showScene()` fired on mount
 * and AppShell's effect immediately called `hideScene()` again. Because the
 * effect also depends on `sceneVisible`, it re-fired on every attempt and won
 * every time, leaving the whole scene parked at `opacity-0 pointer-events-none`.
 * Every shared link rendered a blank, non-interactive page while its data was
 * hydrated and correct underneath.
 *
 * The router and this check read the same `SCENE_ROUTES` (`shared/config/routes.ts`)
 * and match them the same way (`matchPath`), so they can no longer drift apart.
 */
import { matchPath } from "react-router-dom";

import { SCENE_ROUTES } from "@/shared/config/routes";

/**
 * Does `pathname` render the scene shell? Expects a router-relative path (the
 * basename is already stripped by `useLocation`).
 */
export const isSceneRoutePath = (pathname: string): boolean =>
  SCENE_ROUTES.some((pattern) => matchPath(pattern, pathname) !== null);
