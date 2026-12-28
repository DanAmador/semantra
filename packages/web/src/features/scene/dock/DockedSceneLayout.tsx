import "dockview-react/dist/styles/dockview.css";

import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from "dockview-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FunctionComponent } from "react";
import { createPortal } from "react-dom";

import { useDockStore } from "./dockStore";
import { DOCK_THEME } from "./dockTheme";
import { GroupActions, POPOUT_URL } from "./GroupActions";
import { useLayoutStore } from "./layoutStore";
import { ensureSceneGroup, loadLayoutJson } from "./loadLayout";
import { applyNamedLayout, buildPreset, startingLayout } from "./namedLayouts";
import { openPanel } from "./panelCommands";
import { panelDockComponent } from "./PanelContent";
import { SCENE_PANEL_ID } from "./panelIds";
import { listPanels, offeredPanelIds, type PanelDefinition } from "./panelRegistry";
import { PanelTab } from "./PanelTab";
import { PhonePanelSheet } from "./phone/PhonePanelSheet";
import { SceneHostContext, ScenePanel } from "./ScenePanel";
import { bootDock } from "./watchDock";

import { useDrawerPanelBridge } from "@/features/datasets/drawer/useDrawerPanelBridge";
import { SceneSurface } from "@/features/scene/SceneSurface";
import { useDevModeStore } from "@/shared/config/devMode";
import { isStaticMode } from "@/shared/config/staticMode";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { getHost } from "@/shared/host/currentHost";
import { newElement } from "@/shared/lib/dom";

/**
 * Put the starting Layout on screen. A Layout that cannot be built (a throwing kept arrangement, a
 * Panel that fails to add) falls back to how Explore ships, so the Scene is never left without a
 * layout around it and the store is never left half built.
 */
const buildStartingLayout = (api: DockviewApi, rootWidth: number): void => {
  const name = startingLayout({
    active: useLayoutStore.getState().active,
    width: rootWidth,
    staticMode: isStaticMode,
    hostLayout: getHost().preferredLayout,
  });
  // Never `choose`: the starting Layout is not a choice (R9, R10).
  useLayoutStore.getState().setCurrent(name);
  try {
    applyNamedLayout(api, name);
  } catch (error) {
    console.error("A Layout could not be built; opening Explore:", error);
    // The Layout on screen is Explore now: autosave writes into it, never into the one that failed.
    useLayoutStore.getState().setCurrent("explore");
    try {
      const panels = listPanels();
      buildPreset(api, "explore", panels, offeredPanelIds(useDevModeStore.getState().devMode));
    } catch {
      // The Scene alone is still a working layout.
    }
    ensureSceneGroup(api);
  }
};

/** The mounted layout's api, for tests: the dock store's, which the watch sets and clears. */
export const dockApiForTests = (): DockviewApi | null => useDockStore.getState().api;

/** For the live check (plan Task 1, Step 13): load a layout JSON and read the current one from the console. Dev builds only (P8). */
const exposeDockForLiveCheck = (api: DockviewApi): void => {
  if (!import.meta.env.DEV) return;
  (window as Window & { __semantraDock?: unknown }).__semantraDock = {
    api,
    toJSON: () => api.toJSON(),
    loadLayout: (json: unknown) =>
      loadLayoutJson(api, json, (id) => offeredPanelIds(useDevModeStore.getState().devMode).has(id)),
  };
};

const createSceneHost = (): HTMLDivElement => {
  const element = newElement("div");
  element.setAttribute("data-scene-host", "");
  element.className = "relative h-full w-full";
  return element;
};

/**
 * The docked layout (spec §2, §3): dockview around a Scene that is rendered once, into a host
 * element the "scene" panel only re-parents, so no layout operation remounts it. On a phone
 * (spec §10) there is no dockview: the Scene host fills the screen and Panels show in a bottom
 * sheet. Crossing 640 px moves the same host, so the Scene never remounts.
 */
export const DockedSceneLayout = ({ sourceId }: { sourceId: string }) => {
  const [sceneHost] = useState(createSceneHost);
  // One list for the components and the Layouts both, so a Panel a Layout names always has a component.
  const panels = useMemo<readonly PanelDefinition[]>(() => listPanels(), []);
  const components = useMemo<Record<string, FunctionComponent<IDockviewPanelProps>>>(
    () => ({
      [SCENE_PANEL_ID]: ScenePanel,
      ...Object.fromEntries(panels.map((panel) => [panel.id, panelDockComponent(panel)])),
    }),
    [panels],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const stopDockRef = useRef<(() => void) | null>(null);
  const readyApiRef = useRef<DockviewApi | null>(null);
  const phone = useIsPhone();
  // In both branches: it routes through the seam, and the sheet (a child, whose effects run first)
  // is mounted by the time the bridge first shows.
  useDrawerPanelBridge();
  useLayoutEffect(() => {
    if (!phone) return;
    // Going to the phone: dockview is about to dispose its api (in its own passive cleanup, after
    // this). Stop watching it first and clear it from the store, so the seam routes to the sheet and
    // nothing re-boots a dead api. Coming back, dockview announces ready afresh and onReady builds.
    stopDockRef.current?.();
    stopDockRef.current = null;
    readyApiRef.current = null;
  }, [phone]);
  /** Register, build, flush the opens that waited, then watch (pre-flight P2): the one boot. */
  const startDock = (api: DockviewApi, buildLayout: (api: DockviewApi) => void) => {
    stopDockRef.current?.();
    stopDockRef.current = bootDock(api, panels, buildLayout, openPanel);
  };
  useEffect(() => {
    // StrictMode (dev, main.tsx) runs the cleanup below and then this effect again on the same
    // instance, and dockview does not announce ready a second time: watch the same api again, but
    // build nothing again, or the Layout would be built twice. A real remount makes a new instance
    // (and a new dockview), whose own ready boots it.
    const api = readyApiRef.current;
    if (api && !stopDockRef.current) startDock(api, () => {});
    return () => {
      stopDockRef.current?.();
      stopDockRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- startDock only closes over `panels`
  }, [panels]);

  const onReady = ({ api }: DockviewReadyEvent) => {
    readyApiRef.current = api;
    ensureSceneGroup(api);
    startDock(api, (readyApi) =>
      buildStartingLayout(readyApi, rootRef.current?.getBoundingClientRect().width || window.innerWidth),
    );
    exposeDockForLiveCheck(api);
  };

  return (
    <div ref={rootRef} data-docked-layout="" className="relative h-full w-full overflow-clip bg-background text-foreground">
      <SceneHostContext.Provider value={sceneHost}>
        {phone ? (
          <>
            {/* isolate: the Scene's own chrome stacks inside it, so the sheet lies over the Scene's bottom. */}
            <div data-phone-scene="" className="isolate h-full w-full">
              <ScenePanel />
            </div>
            <PhonePanelSheet />
          </>
        ) : (
          <DockviewReact
            theme={DOCK_THEME}
            components={components}
            defaultTabComponent={PanelTab}
            onReady={onReady}
            popoutUrl={POPOUT_URL}
            rightHeaderActionsComponent={GroupActions}
          />
        )}
      </SceneHostContext.Provider>
      {createPortal(<SceneSurface sourceId={sourceId} />, sceneHost)}
    </div>
  );
};
