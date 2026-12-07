import { useEffect, useLayoutEffect } from "react";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { WIKIDATA_SOURCE_NAME } from "@/entities/workspace/workspaceDoc";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

const WIKIDATA_CONNECTOR_ID = "wikidata" as const;

/**
 * The Wikidata source every Scene starts with, read in the browser in both builds. Its id
 * matches what earlier static builds saved, so their Workspaces keep naming the same source.
 */
const DEFAULT_WIKIDATA_SOURCE_ID = "demo-wikidata";

const SceneLoadingScreen = ({ message }: { message: string }) => (
  <div className="flex h-full items-center justify-center bg-slate-950 px-6 text-sm text-slate-200">
    {message}
  </div>
);

const SceneErrorScreen = ({ message }: { message: string }) => (
  <div className="flex h-full items-center justify-center bg-slate-950 px-6">
    <div className="w-full max-w-lg rounded-2xl border border-red-500/30 bg-red-500/10 px-6 py-5 text-sm text-red-100">
      {message}
    </div>
  </div>
);

/**
 * Demo invariant: Wikidata is always attached. A Scene with no Wikidata binding (a fresh
 * workspace, or one restored without it) gets the default one, attached client-side.
 */
export const useDefaultSourceInitialization = () => {
  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  const attachSource = useSceneDataSourceStore((s) => s.attachSource);

  useEffect(() => {
    const hasWikidata = Array.from(attachedSources.values()).some(
      (s) => s.connectorId === WIKIDATA_CONNECTOR_ID,
    );
    if (hasWikidata) return;
    attachSource(DEFAULT_WIKIDATA_SOURCE_ID, WIKIDATA_SOURCE_NAME, WIKIDATA_CONNECTOR_ID);
  }, [attachedSources, attachSource]);
};

/**
 * Re-materializes a hydrated workspace's durable generator queries on first
 * /scene mount (deferred from boot), then falls back to loading any freshly
 * attached source that has no restorable query yet.
 */
const useSceneOnFirstView = () => {
  // A layout effect, not a plain effect: `runSceneRestore` marks the restore pending
  // synchronously, and doing that before the first paint keeps the empty-state card
  // from flashing over a scene that is about to come back (#61).
  useLayoutEffect(() => {
    let cancelled = false;
    void runSceneRestore({ shouldCancel: () => cancelled });
    return () => {
      cancelled = true;
    };
  }, []);
};

export const SceneRoute = () => {
  const { showScene, hideScene, dataStatus, errorMessage } =
    useSceneSessionStore();

  useDefaultSourceInitialization();
  useSceneOnFirstView();

  useEffect(() => {
    showScene();
    return () => {
      hideScene();
    };
  }, [showScene, hideScene]);

  if (dataStatus === "loading" || dataStatus === "idle") {
    return <SceneLoadingScreen message="Loading project workspace…" />;
  }

  if (dataStatus === "error") {
    return <SceneErrorScreen message={errorMessage ?? "An error occurred."} />;
  }

  return null;
};
