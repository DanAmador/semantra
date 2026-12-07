import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { useGraphStore } from "@/entities/brain/store";
import { hydrateWorkspace, parseWorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { withBlockFramingOwnership } from "@/features/scene/camera/resultFraming";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";
import { restoreDatasetCopies } from "@/features/scene/saved/datasetCopies";
import { applyWorkspacePhysics } from "@/features/scene/saved/scenePhysics";
import { useSceneTitle } from "@/features/scene/saved/useSceneTitle";
import { SceneRoute } from "@/features/scene/SceneRoute";
import { frameWholeGraphForSharedLanding } from "@/features/scene/sharing/sharedLanding";
import {
  loadSharedExtras,
  loadSharedWorkspace,
  readSharedDatasetFile,
  SharedLoadError,
  sharedLoadErrorMessage,
} from "@/features/scene/sharing/sharedWorkspaceStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { isSupabaseConfigured } from "@/shared/api/supabaseClient";
import { ROUTES } from "@/shared/config/routes";
import { errorMessage } from "@/shared/lib/errors";
import { Button } from "@/shared/ui";

/**
 * Hydrate a loaded share, telling a version or shape problem apart from
 * everything else.
 *
 * ONLY the document check (`parseWorkspaceDocV1`: version, required keys,
 * runnable query shapes) is tagged `unreadable`, which reads "can't be opened
 * in this version". It runs first and touches no store. A failure later, while
 * restoring a document that parsed fine, is not a version mismatch, so it falls
 * through untagged to the generic sentence.
 */
const hydrateShared = async (doc: Parameters<typeof hydrateWorkspace>[0]) => {
  try {
    parseWorkspaceDocV1(doc);
  } catch (err: unknown) {
    throw new SharedLoadError("unreadable", errorMessage(err, String(err)));
  }
  await hydrateWorkspace(doc);
};

/**
 * Loads a `/shared/:slug` scene, hydrates it into a fully-editable local fork (no
 * read-only lock), then renders the normal `SceneRoute` UI. These loading/error screens
 * mirror `SceneRoute.tsx`'s private ones (unexported), kept in sync deliberately. Each is its
 * page's main landmark, since `AppShell`'s page layer has none of its own (#178).
 */
const SharedLoadingScreen = ({ message }: { message: string }) => (
  <main className="flex h-full items-center justify-center bg-slate-950 px-6 text-sm text-slate-200">
    {message}
  </main>
);

const SharedErrorScreen = ({ message }: { message: string }) => (
  <main className="flex h-full items-center justify-center bg-slate-950 px-6">
    <div className="w-full max-w-lg space-y-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-6 py-5 text-sm text-red-100">
      <p>{message}</p>
      {/* A dead-ended shared-link visitor still gets one path into the app. */}
      <Button asChild size="sm" variant="outline" className="h-7 px-2 text-xs">
        <Link to={ROUTES.root}>Open Semantra</Link>
      </Button>
    </div>
  </main>
);

type LoadState =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "error"; message: string };

/**
 * The Scene still holds this share's fork: the visitor opened it, left for another page
 * (Settings) and came back, say with the browser's Back. Loading it again would clear their
 * edits and put the sharer's scene back.
 */
const holdsForkOf = (slug: string | undefined): boolean => {
  const { originSlug, sceneOpen } = useSceneSessionStore.getState();
  return slug !== undefined && sceneOpen && originSlug === slug;
};

export const SharedSceneRoute = () => {
  const { slug } = useParams<{ slug: string }>();
  const setOriginSlug = useSceneSessionStore((s) => s.setOriginSlug);
  const [state, setState] = useState<LoadState>(() =>
    holdsForkOf(slug) ? { status: "ready" } : { status: "loading" }
  );
  // Guard the async load against React 18 strict-mode double-invoke and slug
  // changes — only the latest run may commit.
  const runIdRef = useRef(0);
  // The tab takes the name it was shared under (#219). Older links have none.
  useSceneTitle(useSceneSessionStore((s) => (s.originSlug === slug ? s.originName : null)));
  const sharedNameRef = useRef<string | null>(null);

  useEffect(() => {
    const runId = ++runIdRef.current;
    const committable = () => runIdRef.current === runId;

    if (!slug) {
      setState({ status: "error", message: "This share link is missing its id." });
      return;
    }

    if (holdsForkOf(slug)) {
      setState({ status: "ready" });
      return;
    }

    // Feature off (env unset): degrade honestly instead of a white screen.
    if (!isSupabaseConfigured()) {
      setState({
        status: "error",
        message: "Sharing isn't configured on this deployment.",
      });
      return;
    }

    setState({ status: "loading" });

    void loadSharedWorkspace(slug)
      .then(async (doc) => {
        // The share's imported Datasets first, so its queries have them to re-run on.
        const extras = await loadSharedExtras(slug);
        sharedNameRef.current = extras.name;
        await restoreDatasetCopies(extras.datasets, readSharedDatasetFile);
        return doc;
      })
      .then((doc) =>
        // The landing owns the camera for the whole restore: each re-run query would frame its
        // own nodes, and the last to settle (a selection, a Group) left the visitor zoomed on a
        // corner of the graph. The landing frames the whole graph once, when it is ready.
        withBlockFramingOwnership(() =>
          // Canonical live-restore sequence — identical to SceneTopBar.handleImport.
          hydrateShared(doc)
            // The layout it was shared in, before its queries bring the nodes back.
            .then(() => applyWorkspacePhysics(doc))
            .then(() => runSceneRestore({ force: true }))
            .then(() => useGraphStore.getState().requestResync())
        )
      )
      .then(() => {
        if (!committable()) return;
        // Record the origin so a later Share records fork lineage and the
        // "viewing a shared scene" banner shows.
        setOriginSlug(slug);
        useSceneSessionStore.getState().setOriginName(sharedNameRef.current);
        // A share's copy is unsaved: a Save here makes a new Workspace, never overwrites one.
        useSceneSessionStore.getState().setSavedWorkspace(null);
        // The visitor's first look is the whole graph, not the last result's frame.
        frameWholeGraphForSharedLanding();
        setState({ status: "ready" });
      })
      .catch((err: unknown) => {
        if (!committable()) return;
        // The raw error is for whoever is debugging, never for the visitor:
        // "Couldn't open this shared scene: <server text>" used to leak
        // database and parser wording onto the page.
        console.debug("[shared-scene] could not open", err);
        setState({ status: "error", message: sharedLoadErrorMessage(err) });
      });
  }, [slug, setOriginSlug]);

  if (state.status === "loading") {
    return <SharedLoadingScreen message="Loading shared scene…" />;
  }
  if (state.status === "error") {
    return <SharedErrorScreen message={state.message} />;
  }

  // Hydration done → render the normal scene. SceneRoute's default-source init
  // is a no-op now that sources are already attached.
  return <SceneRoute />;
};
