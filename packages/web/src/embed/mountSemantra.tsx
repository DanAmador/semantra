import React from "react";
import ReactDOM from "react-dom/client";
import { MemoryRouter } from "react-router-dom";

import "@/index.css";
import "./embed.css";
import "@/features/host-vault/startHostGlue";

import { AppRoot } from "@/app/AppRoot";
import { bootScene } from "@/app/sceneBoot";
import { HOST_GLUE } from "@/features/host-vault/hostGlue";
import { ROUTES } from "@/shared/config/routes";
import { mockApiEnabled } from "@/shared/config/staticMode";
import { setAppScope } from "@/shared/host/appScope";
import { setHost } from "@/shared/host/currentHost";
import type { HostPort } from "@/shared/host/hostPort";
import { applyHostTheme, clearHostTheme } from "@/shared/host/themeFromHost";
import { newElement } from "@/shared/lib/dom";
import { LoadingState } from "@/shared/ui/LoadingState";

export interface SemantraMount {
  unmount(): void;
}

const EmbeddedRoutes = ({ children }: { children: React.ReactNode }) => (
  <MemoryRouter initialEntries={[ROUTES.scene]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    {children}
  </MemoryRouter>
);

/**
 * The app mounted into an element of another app (plugin spec §3): Obsidian's view, natively, with
 * no iframe. The element becomes the scoped root (`.semantra-root`, plugin spec §4), portals render
 * into a scoped container on the host's body, and the host is the app's host until unmount.
 */
export const mountSemantra = (element: HTMLElement, host: HostPort): SemantraMount => {
  const doc = element.ownerDocument;
  const portals = newElement("div", element);
  portals.className = "semantra-root semantra-portals";
  doc.body.appendChild(portals);
  element.classList.add("semantra-root");
  const tabIndexBefore = element.getAttribute("tabindex");
  element.tabIndex = -1;
  // A click on the Scene takes no focus of its own: give it to the root, so keys land inside the scope.
  const focusRoot = () => {
    if (!element.contains(doc.activeElement)) element.focus({ preventScroll: true });
  };
  element.addEventListener("pointerdown", focusRoot);
  const undoHost = setHost(host);
  const undoScope = setAppScope({ root: element, portals });
  // The host's theme before the first paint: the splash and the boot would paint the app's light
  // default otherwise (F8). `startHostTheme` keeps it live once the glue starts.
  applyHostTheme(host.theme.get(), [element, portals]);

  const root = ReactDOM.createRoot(element);
  root.render(
    <div className="flex h-full w-full items-center justify-center">
      <LoadingState message="Loading…" />
    </div>,
  );
  let stopped = false;
  const stops: (() => void)[] = [];
  void (async () => {
    // The local edition is a static build (MSW answers the API in process); the public edition talks
    // to the hosted platform and loads no mock (spec R37).
    if (mockApiEnabled) await import("@/shared/api/mock/staticFetch");
    await bootScene({ restoreWorkspace: false });
    if (stopped) return;
    root.render(
      <React.StrictMode>
        <AppRoot Router={EmbeddedRoutes} />
      </React.StrictMode>,
    );
    for (const start of HOST_GLUE) stops.push(start(host));
  })().catch((error: unknown) => {
    console.error("Semantra could not start.", error);
  });

  return {
    unmount() {
      stopped = true;
      // In reverse order of starting: a later piece of glue may lean on an earlier one.
      for (const stop of stops.splice(0).reverse()) stop();
      root.unmount();
      clearHostTheme([element, portals]);
      portals.remove();
      element.removeEventListener("pointerdown", focusRoot);
      element.classList.remove("semantra-root");
      if (tabIndexBefore === null) element.removeAttribute("tabindex");
      else element.setAttribute("tabindex", tabIndexBefore);
      // In reverse order of setting: `setHost`'s undo is order-sensitive for overlapping hosts.
      undoScope();
      undoHost();
    },
  };
};
