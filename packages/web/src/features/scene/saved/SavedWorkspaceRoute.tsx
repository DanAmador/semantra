import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { confirmDiscardUnsaved } from "./confirmDiscard";
import { restoreDatasetCopies } from "./datasetCopies";
import { openWorkspaceDoc } from "./openWorkspaceDoc";
import { useSceneTitle } from "./useSceneTitle";

import { parseWorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import {
  loadSavedWorkspace,
  readSavedWorkspaceFile,
  savedWorkspaceErrorMessage,
} from "@/features/saved-workspaces/savedWorkspaceApi";
import { SceneRoute } from "@/features/scene/SceneRoute";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { ROUTES, savedWorkspacePath } from "@/shared/config/routes";
import { Button } from "@/shared/ui";
import { Card, CardContent } from "@/shared/ui/primitives/card";
import { Skeleton } from "@/shared/ui/primitives/skeleton";

const BackToWorkspaces = () => (
  <Link
    to={ROUTES.workspaces}
    className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
  >
    <ArrowLeft aria-hidden="true" className="size-3.5" />
    Back to Workspaces
  </Link>
);

const LoadingScreen = () => (
  <Workbench title="Opening Workspace…" above={<BackToWorkspaces />} workspaceLinks width="wide">
    <Card>
      <CardContent role="status" aria-label="Opening Workspace" className="space-y-3 p-6">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </CardContent>
    </Card>
  </Workbench>
);

const ErrorScreen = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <Workbench title="Couldn't open this Workspace" above={<BackToWorkspaces />} workspaceLinks width="wide">
    <Card>
      <CardContent role="alert" className="flex flex-col items-start gap-3 p-6">
        <p className="text-sm text-destructive">{message}</p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </div>
      </CardContent>
    </Card>
  </Workbench>
);

type LoadState = { status: "loading" } | { status: "ready" } | { status: "error"; message: string };

/** The Scene already holds this Workspace: just saved, or opened and left for another page. */
const holds = (id: string | undefined): boolean => {
  const { savedWorkspace, sceneOpen } = useSceneSessionStore.getState();
  return id !== undefined && sceneOpen && savedWorkspace?.id === id;
};

/**
 * `/w/:id`, a Workspace saved to the Account (#219). Loads it, puts it in the Scene, and records it
 * as the Workspace a Save overwrites. Coming back to it from another page keeps the Scene as it was.
 * Under `RequireAuth`, so a signed-out visitor is sent to sign in first.
 */
export const SavedWorkspaceRoute = () => {
  const { id } = useParams<{ id: string }>();
  const [state, setState] = useState<LoadState>(() => (holds(id) ? { status: "ready" } : { status: "loading" }));
  // Only the latest run may commit (strict mode's double effect, a change of id).
  const [attempt, setAttempt] = useState(0);
  const runIdRef = useRef(0);
  const navigate = useNavigate();
  // The Workspace the user agreed to drop unsaved changes for, so a retry does not ask again.
  const agreedRef = useRef<string | null>(null);
  useSceneTitle(useSceneSessionStore((s) => (s.savedWorkspace?.id === id ? s.savedWorkspace?.name : null)));

  useEffect(() => {
    const runId = ++runIdRef.current;
    const committable = () => runIdRef.current === runId;

    if (!id) {
      setState({ status: "error", message: "This address names no Workspace." });
      return;
    }
    if (holds(id)) {
      setState({ status: "ready" });
      return;
    }

    const load = () => {
      setState({ status: "loading" });
      void loadSavedWorkspace(id)
        .then(async (saved) => {
          parseWorkspaceDocV1(saved.doc);
          // Its imported Datasets first, so the queries that name them have them to re-run on. One
          // that can't be read back is missing like any other source: restore skips its queries and
          // says so.
          await restoreDatasetCopies(saved.datasets, readSavedWorkspaceFile);
          await openWorkspaceDoc(saved.doc);
          if (!committable()) return;
          useSceneSessionStore.getState().setOriginSlug(null);
          useSceneSessionStore.getState().setSavedWorkspace({ id: saved.id, name: saved.name });
          useSceneSessionStore.getState().markClean();
          setState({ status: "ready" });
        })
        .catch((err: unknown) => {
          if (!committable()) return;
          console.debug("[saved-workspace] could not open", err);
          setState({ status: "error", message: savedWorkspaceErrorMessage(err) });
        });
    };

    // Leaving the route, or another id, takes the question back.
    const left = new AbortController();
    void (agreedRef.current === id ? Promise.resolve(true) : confirmDiscardUnsaved(left.signal)).then((agreed) => {
      if (left.signal.aborted) return;
      if (!agreed) {
        // Cancel: back to the Scene as it was.
        const held = useSceneSessionStore.getState().savedWorkspace;
        navigate(held ? savedWorkspacePath(held.id) : ROUTES.scene, { replace: true });
        return;
      }
      agreedRef.current = id;
      load();
    });
    return () => left.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one load per Workspace and per retry; `navigate` changes with every address
  }, [id, attempt]);

  if (state.status === "loading") return <LoadingScreen />;
  if (state.status === "error") return <ErrorScreen message={state.message} onRetry={() => setAttempt((n) => n + 1)} />;
  return <SceneRoute />;
};
