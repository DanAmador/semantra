import { ChevronDown, Database, FolderOpen, FolderPlus, Pencil, Save } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { CompactAction, COMPACT_ACTION_CLASS } from "./ToolbarOverflow";
import { TOOLBAR_BUTTON_CLASS } from "./toolbarStyles";

import { useDatasetRows } from "@/features/datasets/drawer/datasetRows";
import {
  DATASETS_COPY,
  fillMessage,
} from "@/features/datasets/drawer/datasetsCopy";
import {
  DATASETS_BUTTON_ID,
  useDatasetsDrawerStore,
} from "@/features/datasets/drawer/datasetsDrawerStore";
import { RenameDialog } from "@/features/saved-workspaces/WorkspacesPage";
import {
  togglePanel,
  usePanelVisible,
} from "@/features/scene/dock/panelCommands";
import { SaveWorkspaceDialog } from "@/features/scene/saved/SaveWorkspaceDialog";
import { useSaveWorkspace } from "@/features/scene/saved/useSaveWorkspace";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { BrandMark } from "@/features/shell/brand/BrandMark";
import { cardDatasets } from "@/features/shell/brand/cardDatasets";
import { WORKSPACE_DOORS } from "@/features/shell/workbench/Workbench";
import { useSceneFit } from "@/features/shell/zones/sceneFit";
import { tourAnchorProps } from "@/features/tour/tourAnchors";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { ROUTES } from "@/shared/config/routes";
import { isStaticMode } from "@/shared/config/staticMode";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { getHost, useHostValue } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import {
  Button,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/shared/ui";

/** A Dataset in the Scene, as a row: its swatch and name (and a green dot while it is live); it opens in the Datasets Panel. */
const DatasetRow = ({
  sourceId,
  name,
  live,
  tone,
}: {
  sourceId: string;
  name: string;
  live: boolean;
  tone?: string;
}) => (
  <PopoverClose asChild>
    <Button
      variant="ghost"
      size="sm"
      // A live Dataset's name, as a screen reader hears it: "Wikidata, live".
      aria-label={
        live ? fillMessage(DATASETS_COPY.liveDataset, { name }) : name
      }
      title={name}
      onClick={() => useDatasetsDrawerStore.getState().openDataset(sourceId)}
      className={COMPACT_ACTION_CLASS}
    >
      <span
        aria-hidden="true"
        className="h-3 w-3 shrink-0 rounded-[3px]"
        style={{ backgroundColor: tone }}
      />
      <span className="min-w-0 truncate">{name}</span>
      {live ? (
        <span
          data-live-dot=""
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
        />
      ) : null}
    </Button>
  </PopoverClose>
);

/** No Save in the local-only public plugin (ticket 292): a constant choice, so its file carries none of Save's code. */
const NO_SAVE = { save: () => undefined, dialogOpen: false, setDialogOpen: (_open: boolean) => undefined };
const useMenuSave = isLocalOnly ? () => NO_SAVE : useSaveWorkspace;

/**
 * The Workspace menu (ticket quiet-scene/132): the strip's one button, the brand mark with the
 * Workspace's name and a chevron. It holds what the strip used to spread over six controls: the
 * Datasets in the Scene (each opens in the Datasets Panel), Datasets itself, Save (an Account's,
 * not in the static demo) and the Workspace overview. Below `name` the mark alone is the button. The
 * trigger is where focus returns when a Dataset's page closes (`DATASETS_BUTTON_ID`) and carries the
 * `datasets` tour anchor.
 */
export const WorkspaceMenu = () => {
  const fit = useSceneFit();
  const rows = useDatasetRows();
  const { shown } = cardDatasets(rows);
  const toneOf = new Map(rows.map((row) => [row.sourceId, row.tone]));
  const datasetsShown = usePanelVisible("datasets");
  const savedWorkspace = useSceneSessionStore((s) => s.savedWorkspace);
  const { save, dialogOpen, setDialogOpen } = useMenuSave();
  const [renaming, setRenaming] = useState(false);
  const host = getHost();
  const vault = useHostValue(host.vault);
  const vaultName = (host.vaultName ?? vault?.name)?.trim() || undefined;
  const inVault = vaultName !== undefined;
  const name = inVault ? vaultName : (savedWorkspace?.name ?? WORKSPACE_COPY.browserName);
  const showNotSaved = !inVault && !savedWorkspace;
  const buttonTitle = inVault
    ? `${name}: Datasets and the Workspace overview`
    : `${name}${savedWorkspace ? "" : ` · ${WORKSPACE_COPY.notSaved}`}: Datasets, Save and the Workspace overview`;
  const saveTitle = savedWorkspace
    ? `Save "${savedWorkspace.name}" to your Account`
    : "Save this Workspace to your Account";

  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            id={DATASETS_BUTTON_ID}
            aria-label={`${name} menu`}
            title={buttonTitle}
            {...tourAnchorProps("datasets")}
            className={cn(TOOLBAR_BUTTON_CLASS, "min-w-0 shrink gap-2 px-1.5")}
          >
            <BrandMark className="text-primary" />
            {fit.name ? (
              <span className="flex h-5 min-w-[3rem] flex-wrap items-baseline overflow-hidden text-sm leading-tight text-slate-50">
                <span
                  data-workspace-name=""
                  className="max-w-full truncate font-serif text-base max-sm:text-sm"
                >
                  {name}
                </span>
                {showNotSaved ? (
                  <span className="ml-1 whitespace-nowrap text-xs font-normal text-slate-400 max-sm:sr-only">{` · ${WORKSPACE_COPY.notSaved}`}</span>
                ) : null}
              </span>
            ) : inVault ? null : (
              <span
                aria-hidden="true"
                data-saved-dot={savedWorkspace ? "saved" : "unsaved"}
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  savedWorkspace ? "bg-emerald-400" : "bg-signal",
                )}
              />
            )}
            {/* The tightest rows give the chevron's room to Search. */}
            {fit.splitGroup ? (
              <ChevronDown
                aria-hidden="true"
                className="h-3 w-3 shrink-0 text-slate-400"
              />
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          collisionPadding={8}
          aria-label={inVault ? `${name} menu` : "Workspace menu"}
          className="max-h-[var(--radix-popover-content-available-height)] w-72 overflow-y-auto border-white/15 bg-slate-900/95 p-1.5 text-slate-100 backdrop-blur-sm"
        >
          <div className="flex flex-col gap-0.5">
            {shown.map((dataset) => (
              <DatasetRow
                key={dataset.sourceId}
                {...dataset}
                tone={toneOf.get(dataset.sourceId)}
              />
            ))}
            <CompactAction
              icon={Database}
              label={DATASETS_COPY.heading}
              pressed={datasetsShown}
              onClick={() => togglePanel("datasets")}
              closesMenu
            />
            {isStaticMode ? null : (
              <CompactAction
                icon={Save}
                label="Save"
                title={saveTitle}
                onClick={save}
              />
            )}
            {isStaticMode || !savedWorkspace ? null : (
              <CompactAction
                icon={Pencil}
                label="Rename"
                onClick={() => setRenaming(true)}
                closesMenu
              />
            )}
            <PopoverClose asChild>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={COMPACT_ACTION_CLASS}
              >
                <Link to={ROUTES.workspace} title={WORKSPACE_COPY.openOverview}>
                  <FolderOpen className="h-4 w-4" aria-hidden="true" />
                  Workspace overview
                </Link>
              </Button>
            </PopoverClose>
            {isStaticMode ? null : (
              <>
                <PopoverClose asChild>
                  <Button asChild variant="ghost" size="sm" className={COMPACT_ACTION_CLASS}>
                    <Link to={ROUTES.workspaces}>
                      <FolderOpen className="h-4 w-4" aria-hidden="true" />
                      {WORKSPACE_DOORS.list}
                    </Link>
                  </Button>
                </PopoverClose>
                <PopoverClose asChild>
                  <Button asChild variant="ghost" size="sm" className={COMPACT_ACTION_CLASS}>
                    <Link to={ROUTES.scene}>
                      <FolderPlus className="h-4 w-4" aria-hidden="true" />
                      {WORKSPACE_DOORS.create}
                    </Link>
                  </Button>
                </PopoverClose>
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {!isLocalOnly && renaming && savedWorkspace ? (
        <RenameDialog
          workspace={{ ...savedWorkspace, updatedAt: "" }}
          onClose={() => setRenaming(false)}
          onRenamed={() => undefined}
        />
      ) : null}
      {/* No Save to an Account in the local-only public plugin (ticket 292), nor its dialog in the file. */}
      {!isLocalOnly && dialogOpen ? (
        <SaveWorkspaceDialog open={dialogOpen} onOpenChange={setDialogOpen} />
      ) : null}
    </>
  );
};
