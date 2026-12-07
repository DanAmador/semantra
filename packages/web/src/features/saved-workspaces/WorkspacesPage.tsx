import { Plus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import {
  deleteSavedWorkspace,
  listSavedWorkspaces,
  MAX_WORKSPACE_NAME_LENGTH,
  renameSavedWorkspace,
  savedWorkspaceErrorMessage,
  type SavedWorkspaceSummary,
} from "./savedWorkspaceApi";

import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { ROUTES, savedWorkspacePath } from "@/shared/config/routes";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/primitives/alert-dialog";
import { Button } from "@/shared/ui/primitives/button";
import { Card, CardContent } from "@/shared/ui/primitives/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";
import { Input } from "@/shared/ui/primitives/input";
import { Skeleton } from "@/shared/ui/primitives/skeleton";

type ListState =
  | { status: "loading" }
  | { status: "ready"; workspaces: SavedWorkspaceSummary[] }
  | { status: "error"; message: string };

const savedAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Rename dialog, shared by the list and the Workspace menu. If the open Scene holds this Workspace, its name is set at once (pill, overview title, tab). */
export const RenameDialog = ({
  workspace,
  onClose,
  onRenamed,
}: {
  workspace: SavedWorkspaceSummary;
  onClose: () => void;
  onRenamed: () => void;
}) => {
  const [name, setName] = useState(workspace.name);
  const [pending, setPending] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || pending) return;
    setPending(true);
    try {
      await renameSavedWorkspace(workspace.id, name);
      const held = useSceneSessionStore.getState().savedWorkspace;
      if (held?.id === workspace.id) {
        useSceneSessionStore
          .getState()
          .setSavedWorkspace({ id: held.id, name: name.trim().slice(0, MAX_WORKSPACE_NAME_LENGTH) });
      }
      onRenamed();
      onClose();
    } catch (err) {
      console.debug("[workspaces] could not rename", err);
      toast.error(savedWorkspaceErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename Workspace</DialogTitle>
        </DialogHeader>
        <form id="rename-workspace-form" onSubmit={(event) => void onSubmit(event)}>
          <Input
            aria-label="Name"
            value={name}
            maxLength={MAX_WORKSPACE_NAME_LENGTH}
            onChange={(event) => setName(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            disabled={pending}
          />
        </form>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button size="sm" type="submit" form="rename-workspace-form" disabled={pending || !name.trim()}>
            Rename
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const DeleteDialog = ({
  workspace,
  onClose,
  onDeleted,
}: {
  workspace: SavedWorkspaceSummary;
  onClose: () => void;
  onDeleted: () => void;
}) => {
  const [pending, setPending] = useState(false);
  const remove = async () => {
    if (pending) return;
    setPending(true);
    try {
      await deleteSavedWorkspace(workspace.id);
      onDeleted();
    } catch (err) {
      console.debug("[workspaces] could not delete", err);
      toast.error(savedWorkspaceErrorMessage(err));
      setPending(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => (open || pending ? undefined : onClose())}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-serif text-xl font-normal">{`Delete "${workspace.name}"?`}</AlertDialogTitle>
          <AlertDialogDescription>{"It leaves your Account for good. This can't be undone."}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              // Keep the dialog open until the delete settles.
              event.preventDefault();
              void remove();
            }}
          >
            {pending ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * `/workspaces` (#219, bare bones): the Account's saved Workspaces, last saved first, each with
 * Open, Rename and Delete; "New Workspace" opens the unsaved `/scene`. No sizes, search or sorting.
 * A Workbench page under `RequireAuth`; it imports nothing of the Scene.
 */
export const WorkspacesPage = () => {
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [renaming, setRenaming] = useState<SavedWorkspaceSummary | null>(null);
  const [deleting, setDeleting] = useState<SavedWorkspaceSummary | null>(null);

  const reload = useCallback(() => {
    void listSavedWorkspaces()
      .then((workspaces) => setState({ status: "ready", workspaces }))
      .catch((err: unknown) => {
        console.debug("[workspaces] could not list", err);
        setState({ status: "error", message: savedWorkspaceErrorMessage(err) });
      });
  }, []);

  useEffect(reload, [reload]);

  return (
    <Workbench
      title="Workspaces"
      description="The Workspaces saved to your Account."
      width="wide"
      action={
        <Button asChild size="sm">
          <Link to={ROUTES.scene}>
            <Plus aria-hidden="true" />
            New Workspace
          </Link>
        </Button>
      }
    >
      <Card>
        <CardContent className="p-0">
          {state.status === "loading" ? (
            <div role="status" aria-label="Loading Workspaces" className="divide-y divide-border">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 px-6 py-4">
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-32" />
                  </div>
                  <Skeleton className="h-8 w-16" />
                </div>
              ))}
            </div>
          ) : state.status === "error" ? (
            <div role="alert" className="flex flex-col items-start gap-3 p-6">
              <p className="text-sm text-destructive">{state.message}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setState({ status: "loading" });
                  reload();
                }}
              >
                Retry
              </Button>
            </div>
          ) : state.workspaces.length === 0 ? (
            <div className="flex flex-col items-start gap-3 p-6">
              <p className="text-sm text-muted-foreground">
                Nothing saved yet. Open a Scene and use Save to keep it here.
              </p>
              <Button asChild size="sm" variant="outline">
                <Link to={ROUTES.scene}>
                  <Plus aria-hidden="true" />
                  New Workspace
                </Link>
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {state.workspaces.map((workspace) => (
                <li key={workspace.id} className="flex flex-wrap items-center gap-3 px-6 py-4">
                  <div className="min-w-0 flex-1">
                    <Link
                      to={savedWorkspacePath(workspace.id)}
                      className="block truncate font-medium underline-offset-4 hover:underline"
                    >
                      {workspace.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      Saved {savedAt.format(new Date(workspace.updatedAt))}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button asChild size="sm" variant="outline">
                      <Link to={savedWorkspacePath(workspace.id)}>Open</Link>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRenaming(workspace)}>
                      Rename
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(workspace)}>
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {renaming ? (
        <RenameDialog workspace={renaming} onClose={() => setRenaming(null)} onRenamed={reload} />
      ) : null}
      {deleting ? (
        <DeleteDialog
          workspace={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            reload();
          }}
        />
      ) : null}
    </Workbench>
  );
};
