import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { saveOverWorkspace } from "./saveWorkspace";

import { SavedWorkspaceError, savedWorkspaceErrorMessage } from "@/features/saved-workspaces/savedWorkspaceApi";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useAuth } from "@/shared/auth/AuthProvider";

/**
 * The toolbar's Save (#219). A Scene that holds a saved Workspace is saved over it at once (the
 * last save wins); anything else opens the dialog, which asks for a name or for a sign-in. A saved
 * Workspace deleted elsewhere is forgotten, and the dialog saves it as a new one.
 */
export const useSaveWorkspace = () => {
  const { session } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const saving = useRef(false);

  const save = useCallback(() => {
    const { savedWorkspace } = useSceneSessionStore.getState();
    if (!savedWorkspace || !session || session.isStub) {
      setDialogOpen(true);
      return;
    }
    if (saving.current) return;
    saving.current = true;
    // Uploading imported files can take a few seconds, so the toast says it is on its way.
    const toastId = toast.loading(`Saving "${savedWorkspace.name}"…`);
    void saveOverWorkspace(savedWorkspace.id)
      .then(() => toast.success(`Saved "${savedWorkspace.name}".`, { id: toastId }))
      .catch((err: unknown) => {
        console.debug("[save-workspace] could not save", err);
        if (err instanceof SavedWorkspaceError && err.kind === "not-found") {
          toast.dismiss(toastId);
          useSceneSessionStore.getState().setSavedWorkspace(null);
          setDialogOpen(true);
          return;
        }
        toast.error(savedWorkspaceErrorMessage(err), { id: toastId });
      })
      .finally(() => {
        saving.current = false;
      });
  }, [session]);

  return { save, dialogOpen, setDialogOpen };
};
