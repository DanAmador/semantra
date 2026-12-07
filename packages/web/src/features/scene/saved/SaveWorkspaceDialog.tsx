import { Loader2, Save, TriangleAlert } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { saveNewWorkspace } from "./saveWorkspace";

import { openHostSignIn } from "@/features/host-vault/hostSignInStore";
import { MAX_WORKSPACE_NAME_LENGTH, savedWorkspaceErrorMessage } from "@/features/saved-workspaces/savedWorkspaceApi";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useAuth } from "@/shared/auth/AuthProvider";
import { ROUTES, savedWorkspacePath } from "@/shared/config/routes";
import { isEmbedded } from "@/shared/host/currentHost";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/shared/ui";

interface SaveWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DEFAULT_NAME = "Untitled Workspace";

/**
 * The first Save of a Workspace (#219): signed out, it leads to `/login` and back; signed in, it
 * asks for a name, saves the Workspace to the Account and moves the Scene to `/w/:id`. Later Saves
 * overwrite without this dialog (`useSaveWorkspace`).
 */
export const SaveWorkspaceDialog = ({ open, onOpenChange }: SaveWorkspaceDialogProps) => {
  const { session } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [name, setName] = useState(DEFAULT_NAME);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(DEFAULT_NAME);
    setError(null);
  }, [open]);

  // A stub session (local development, the static demo) is no Account Supabase knows.
  const canSave = session !== null && !session.isStub;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave || pending || !name.trim()) return;
    setPending(true);
    setError(null);
    try {
      const saved = await saveNewWorkspace(name);
      const sceneSession = useSceneSessionStore.getState();
      // Set before navigating, so `/w/:id` finds the Scene already holding it and loads nothing.
      sceneSession.setSavedWorkspace({ id: saved.id, name: saved.name });
      sceneSession.setOriginSlug(null);
      navigate(savedWorkspacePath(saved.id), { replace: true });
      onOpenChange(false);
      toast.success(`Saved "${saved.name}".`);
    } catch (err) {
      console.debug("[save-workspace] could not save", err);
      setError(savedWorkspaceErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Save className="h-4 w-4" />
            {canSave ? "Save this Workspace" : "Sign in to save this Workspace"}
          </DialogTitle>
          <DialogDescription>
            {canSave
              ? "Keeps its Datasets, imported files included, its queries and its look on your Account, so you can open it in any browser."
              : session?.isStub
                ? "Saving needs a Google or GitHub sign-in, and this build signs you in as a test user."
                : "Saved Workspaces belong to an Account. Sign in with Google or GitHub, then save."}
          </DialogDescription>
        </DialogHeader>

        {canSave ? (
          <form id="save-workspace-form" onSubmit={(event) => void onSubmit(event)} className="space-y-2">
            <label htmlFor="save-workspace-name" className="text-xs font-medium text-muted-foreground">
              Name
            </label>
            <Input
              id="save-workspace-name"
              value={name}
              maxLength={MAX_WORKSPACE_NAME_LENGTH}
              onChange={(event) => setName(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              disabled={pending}
            />
          </form>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <TriangleAlert className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          {canSave ? (
            <Button size="sm" type="submit" form="save-workspace-form" disabled={pending || !name.trim()}>
              {pending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving…
                </>
              ) : (
                "Save"
              )}
            </Button>
          ) : session?.isStub ? null : isEmbedded() ? (
            // Inside a host the sign-in goes through the system browser, from the host's dialog (R24).
            <Button
              size="sm"
              onClick={() => {
                onOpenChange(false);
                openHostSignIn();
              }}
            >
              Sign in
            </Button>
          ) : (
            <Button asChild size="sm">
              <Link to={ROUTES.login} state={{ from: location }}>
                Sign in
              </Link>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
