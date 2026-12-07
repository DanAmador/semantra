import { Suspense } from "react";

import { DATASET_PAGE_COPY } from "./datasetPageCopy";
import { NothingOpen } from "./NothingOpen";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";

import { lazyWithRetry, PageErrorBoundary } from "@/features/shell/ShellErrorBoundary";
import { useSceneOpenBehind } from "@/features/shell/workbench/sceneBehind";
import { Workbench } from "@/features/shell/workbench/Workbench";

// The part that reads the Scene's stores, asked for only while a Scene is alive behind the page,
// when the Scene's code is already there: the page opened on its own downloads none of it.
const DatasetView = lazyWithRetry(() => import("./dataset/DatasetView").then((module) => ({ default: module.DatasetView })));

/** What shows for the moment the page's own code takes to arrive. */
const Reading = () => (
  <Workbench title={DATASET_PAGE_COPY.loadingTitle} width="full">
    <p role="status" className="text-sm text-muted-foreground">
      {WORKSPACE_COPY.loading}
    </p>
  </Workbench>
);

/**
 * A Dataset's page at `/workspace/datasets/:id` (#205; the look is variant A of #203, tabs): its
 * Records, its Files and its Mapping, each at its own address, in the Workbench's widest column
 * with the Scene kept alive and parked behind it, as the Workspace overview has it. Opened with no
 * Scene alive it says "Nothing is open", as the overview does. This module imports nothing of the
 * Scene, so a boot onto the page loads no canvas (`PAGES_WITHOUT_SCENE`).
 */
export const DatasetPageRoute = () => {
  const sceneOpen = useSceneOpenBehind();
  if (!sceneOpen) return <NothingOpen />;
  return (
    <PageErrorBoundary title={DATASET_PAGE_COPY.loadingTitle}>
      <Suspense fallback={<Reading />}>
        <DatasetView />
      </Suspense>
    </PageErrorBoundary>
  );
};
