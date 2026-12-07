import { useOutletContext } from "react-router-dom";

import { ROUTES } from "@/shared/config/routes";

/** What the app's layout tells the page in its outlet (`AppLayout`, `AppShell`). */
export interface AppOutletContext {
  /** A Scene is open behind this page, so going back to it returns to it as it was. */
  sceneOpen: boolean;
  /**
   * The address of the Scene behind this page: the Scene route it was last shown on, so a way back
   * from a shared Scene returns to `/shared/:slug` and not to `/scene` (#204). Left out by a layout
   * with no Scene; a way back then goes to `/scene`.
   */
  scenePath?: string;
}

/**
 * Is a Scene open behind this page? Read from the layout rather than the Scene's own session
 * store, which would pull the Scene's code into every page. False outside the app's layout.
 */
export const useSceneOpenBehind = (): boolean =>
  useOutletContext<AppOutletContext | null | undefined>()?.sceneOpen ?? false;

/** Where a way back to the Scene goes: the route the Scene behind this page was last shown on. */
export const useScenePath = (): string =>
  useOutletContext<AppOutletContext | null | undefined>()?.scenePath ?? ROUTES.scene;
