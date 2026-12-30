import { createContext, useContext, type ReactNode } from "react";

import { appScopeRoots, portalContainer } from "@/shared/host/appScope";

/**
 * Where Radix portals mount: inside a Panel, that Panel's own document body, so a popped-out Panel's
 * menus open in its window (docked layout R18); when the app is mounted inside another app (the
 * Obsidian plugin), the scoped portal container, so portals keep the app's styles (plugin spec §4,
 * R5). A Panel's container wins only when it is in another document than the scoped one: embedded in
 * the same document, a docked Panel's body is the host's, and the scoped container wins. Null in a
 * browser tab outside a Panel: portals keep their default, the document's body.
 */
const PortalContainerContext = createContext<HTMLElement | null>(null);

export const PortalContainerProvider = ({ container, children }: { container: HTMLElement | null; children: ReactNode }) => (
  <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>
);

export const usePortalContainer = (): HTMLElement | null => {
  const panel = useContext(PortalContainerContext);
  const scoped = portalContainer();
  // A Panel always names its own document's body. Embedded, in the host's own document, that body is the
  // host's: the scoped container (which carries the app's styles) wins there. A popped-out Panel is in a
  // different document, so its own body still wins.
  if (panel && scoped && panel.ownerDocument === scoped.ownerDocument) return scoped;
  return panel ?? scoped ?? null;
};

/**
 * What an open menu keeps inside: the host's pane (Obsidian), not its whole window, so a menu in a narrow
 * side pane never spills over the note beside it. Undefined in a browser tab and in a popped-out Panel,
 * where the window is the edge.
 */
export const useMenuBoundary = (): Element | undefined => {
  const container = usePortalContainer();
  const pane = appScopeRoots()[0];
  return pane && container?.ownerDocument === pane.ownerDocument ? pane : undefined;
};
