import { Save } from "lucide-react";
import { useId, useState } from "react";

import { AddDataCard } from "./AddDataCard";
import { DatasetCard } from "./DatasetCard";
import { FILTER_ABOVE, FILTER_COPY, filterDatasets } from "./datasetFilter";
import { WORKSPACE_LINE } from "./sceneReturn";
import { SummaryStrip } from "./SummaryStrip";
import { useWorkspaceOverview } from "./useWorkspaceOverview";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { SaveWorkspaceDialog } from "@/features/scene/saved/SaveWorkspaceDialog";
import { useSaveWorkspace } from "@/features/scene/saved/useSaveWorkspace";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { UpgradeGate } from "@/shared/auth/UpgradeGate";
import { isProEnabled } from "@/shared/config/pro";
import { isStaticMode } from "@/shared/config/staticMode";
import { Button } from "@/shared/ui/primitives/button";

/**
 * Save Workspace: the same Save as the Workspace menu's (`useSaveWorkspace`). Signed in, it saves,
 * asking for a name the first time; signed out, its dialog offers Sign in. Whether saving becomes
 * Without the plan that keeps Workspaces it is the one Upgrade prompt instead (`UpgradeGate`, #183).
 */
const SaveWorkspaceButton = () => {
  const { save, dialogOpen, setDialogOpen } = useSaveWorkspace();
  return (
    <UpgradeGate feature="savedWorkspaces">
      <Button type="button" variant="outline" onClick={save} data-save-workspace="" className="gap-2">
        <Save aria-hidden="true" />
        {WORKSPACE_COPY.save}
      </Button>
      <SaveWorkspaceDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </UpgradeGate>
  );
};

/** What is kept, said plainly (#203 ruling 12): nothing past a reload, except the bundled sample. */
/** The kept note without its Pro sentence, for a build with Pro off (#182). */
const KEPT_BODY_FREE =
  "Nothing here is saved. Reload the tab and the files you dropped are gone, with their Datasets. Only the bundled sample comes back on its own.";

const KeptNote = () => (
  <section
    aria-label={WORKSPACE_COPY.kept.heading}
    data-kept-note=""
    className="rounded-xl border border-dashed border-border px-5 py-4 text-sm"
  >
    <h2 className="font-medium">{WORKSPACE_COPY.kept.heading}</h2>
    {/* "What Pro keeps" links to Pricing from here once that page exists (#169). */}
    <p className="mt-0.5 max-w-3xl text-muted-foreground">{isProEnabled() ? WORKSPACE_COPY.kept.body : KEPT_BODY_FREE}</p>
  </section>
);

/**
 * The Workspace overview while a Scene is alive behind it (#204; the look is variant B of #203,
 * Blueprint cards): the Workspace's name with Save, a strip of four figures, one card per Dataset
 * whose face is its Blueprint, Add data, and the note on what is kept. It reads the Scene's own
 * stores, so it is loaded only once there is a Scene (`WorkspaceOverviewPage`).
 */
export const WorkspaceOverview = () => {
  const overview = useWorkspaceOverview();
  const headingId = useId();
  // The saved Workspace this Scene holds (#212): its name titles the page, and the not-saved note goes.
  const savedWorkspace = useSceneSessionStore((s) => s.savedWorkspace);
  // A kind or a relation on a Blueprint opens its table on the Dataset's page (#205).
  const canPick = overview.datasets.length > 0;
  const [filter, setFilter] = useState("");
  const filtering = overview.datasets.length > FILTER_ABOVE;
  const shown = filtering ? filterDatasets(overview.datasets, filter) : overview.datasets;

  return (
    <Workbench
      title={savedWorkspace?.name ?? WORKSPACE_COPY.browserName}
      action={isStaticMode ? undefined : <SaveWorkspaceButton />}
      width="wide"
      workspaceLinks
      backFocus={WORKSPACE_LINE}
    >
      <SummaryStrip figures={overview.figures} />

      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={headingId} className="font-serif text-2xl font-normal leading-tight">
            {WORKSPACE_COPY.datasets.heading}
          </h2>
          <span className="font-mono text-xs text-muted-foreground">
            {fillMessage(WORKSPACE_COPY.datasets.inScene, { count: overview.inScene })}
          </span>
        </div>
        {canPick ? <p className="text-sm text-muted-foreground">{WORKSPACE_COPY.datasets.pickHint}</p> : null}
        {overview.datasets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{WORKSPACE_COPY.datasets.none}</p>
        ) : null}
        {filtering ? (
          <input
            type="search"
            data-dataset-filter=""
            aria-label={FILTER_COPY.label}
            placeholder={FILTER_COPY.placeholder}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        ) : null}
        {filtering && shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">{FILTER_COPY.none.replace("{text}", filter.trim())}</p>
        ) : null}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {shown.map((dataset) => (
            <DatasetCard key={dataset.sourceId} dataset={dataset} />
          ))}
          <AddDataCard className="min-h-[14rem]" />
        </div>
      </section>

      {savedWorkspace ? null : <KeptNote />}
    </Workbench>
  );
};
