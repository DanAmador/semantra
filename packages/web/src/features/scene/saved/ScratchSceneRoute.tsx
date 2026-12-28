import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { confirmDiscardUnsaved } from "./confirmDiscard";
import { EMPTY_WORKSPACE_DOC, openWorkspaceDoc } from "./openWorkspaceDoc";

import { SceneRoute } from "@/features/scene/SceneRoute";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { savedWorkspacePath } from "@/shared/config/routes";

/**
 * `/scene`, the browser's unsaved Workspace (#169 ruling: `/scene` = unsaved scratch). The Scene
 * stays alive behind every page, so after a Save moved it to `/w/:id` it still holds that saved
 * Workspace: opening `/scene` then empties it first, or a Save here would overwrite the saved one.
 * Otherwise it is the plain Scene.
 *
 * Checked as the route opens only: the first Save records the saved Workspace while `/scene` is
 * still showing, just before it moves to `/w/:id`, and that must not empty the Scene it saved.
 */
export const ScratchSceneRoute = () => {
  const [emptying, setEmptying] = useState(() => useSceneSessionStore.getState().savedWorkspace !== null);

  const navigate = useNavigate();

  useEffect(() => {
    if (!emptying) return;
    // Emptying drops what was changed since the last save, so ask first (#215). Leaving the route takes the question back.
    const left = new AbortController();
    void confirmDiscardUnsaved(left.signal).then((agreed) => {
      if (left.signal.aborted) return;
      const session = useSceneSessionStore.getState();
      if (!agreed) {
        // Cancel: back to the saved Workspace the Scene still holds.
        navigate(savedWorkspacePath(session.savedWorkspace!.id), { replace: true });
        return;
      }
      session.setSavedWorkspace(null);
      session.setOriginSlug(null);
      void openWorkspaceDoc(EMPTY_WORKSPACE_DOC)
        .catch((err: unknown) => console.debug("[scene] could not empty the Scene", err))
        .finally(() => {
          useSceneSessionStore.getState().markClean();
          setEmptying(false);
        });
    });
    return () => left.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the route opens
  }, []);

  if (emptying) return null;
  return <SceneRoute />;
};
