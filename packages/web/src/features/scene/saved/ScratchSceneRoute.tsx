import { useEffect, useRef, useState } from "react";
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
  const askedRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!emptying) return;
    const session = useSceneSessionStore.getState();
    // Emptying drops what was changed since the last save, so ask first (#215). Strict mode's second run must not ask again.
    if (askedRef.current === null) {
      askedRef.current = confirmDiscardUnsaved();
      if (!askedRef.current) {
        // Cancel: back to the saved Workspace the Scene still holds.
        navigate(savedWorkspacePath(session.savedWorkspace!.id), { replace: true });
        return;
      }
    } else if (!askedRef.current || session.savedWorkspace === null) return;
    session.setSavedWorkspace(null);
    session.setOriginSlug(null);
    void openWorkspaceDoc(EMPTY_WORKSPACE_DOC)
      .catch((err: unknown) => console.debug("[scene] could not empty the Scene", err))
      .finally(() => {
        useSceneSessionStore.getState().markClean();
        setEmptying(false);
      });
    // Once, as the route opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (emptying) return null;
  return <SceneRoute />;
};
