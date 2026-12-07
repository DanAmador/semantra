import { Suspense } from "react";

import { NothingOpen } from "./NothingOpen";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";

import { lazyWithRetry, PageErrorBoundary } from "@/features/shell/ShellErrorBoundary";
import { useSceneOpenBehind } from "@/features/shell/workbench/sceneBehind";
import { Workbench } from "@/features/shell/workbench/Workbench";

// The part that reads the Scene's stores. Asked for only while a Scene is alive behind the page,
// when the Scene's code is already there, so the page opened on its own downloads none of it.
const WorkspaceOverview = lazyWithRetry(() =>
  import("./overview/WorkspaceOverview").then((module) => ({ default: module.WorkspaceOverview })),
);

/** What shows for the moment the overview's own code takes to arrive. */
const Reading = () => (
  <Workbench title={WORKSPACE_COPY.browserName} width="wide">
    <p role="status" className="text-sm text-muted-foreground">
      {WORKSPACE_COPY.loading}
    </p>
  </Workbench>
);

/**
 * The Workspace overview at `/workspace` (#204): every Dataset in the Scene, what read it, and
 * what it can do, on the app's page layout with the Scene kept alive and parked behind it, as
 * Settings has it. Opened with no Scene alive it says "Nothing is open" and offers the way to the
 * Scene. This module imports nothing of the Scene, so a boot onto the page loads no canvas
 * (`PAGES_WITHOUT_SCENE`).
 */
export const WorkspaceOverviewPage = () => {
  const sceneOpen = useSceneOpenBehind();
  if (!sceneOpen) return <NothingOpen />;
  return (
    <PageErrorBoundary title={WORKSPACE_COPY.browserName}>
      <Suspense fallback={<Reading />}>
        <WorkspaceOverview />
      </Suspense>
    </PageErrorBoundary>
  );
};
