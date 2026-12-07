import { useEffect } from "react";

import { DockedSceneLayout } from "./dock/DockedSceneLayout";

import { useFirstAttachedSourceId } from "@/entities/source/sceneDataSourceStore";
import { useSourceVisualStyleSync } from "@/features/scene/graph/style/useSourceVisualStyleSync";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

/**
 * Top-level shell that synchronizes the kind colours, marks the Scene's data ready (every
 * source is read in the browser, so there is nothing to wait for) and renders the scene layout.
 */
export const PersistentSceneShell = () => {
  const firstAttachedId = useFirstAttachedSourceId();
  const setDataStatus = useSceneSessionStore((s) => s.setDataStatus);
  useSourceVisualStyleSync();

  useEffect(() => {
    setDataStatus("ready");
  }, [setDataStatus]);

  return <DockedSceneLayout sourceId={firstAttachedId ?? ""} />;
};
