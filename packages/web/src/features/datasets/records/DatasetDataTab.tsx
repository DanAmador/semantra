import { Maximize2 } from "lucide-react";
import { Link } from "react-router-dom";

import { useDatasetRecords } from "./datasetRecords";
import { DatasetRecordsTable, useTablesOf, type DatasetRecordsTableProps } from "./DatasetRecordsTable";
import { TableSelect } from "./RecordsControls";
import { RECORDS_COPY } from "./recordsCopy";
import { recordsPageHref } from "./recordsPage";
import { recordsViewOf, useRecordsViewStore } from "./recordsViewStore";

import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { DATASETS_BUTTON_ID } from "@/features/datasets/drawer/datasetsDrawerStore";
import { lowerPanels } from "@/features/scene/dock/panelCommands";
import { MORE_ACTIONS_BUTTON_ID } from "@/features/shell/toolbar/toolbarStyles";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { requestAnimationFrame } from "@/shared/lib/timers";
import { Button } from "@/shared/ui/primitives/button";

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Where focus returns when the sheet lowers: the strip's Datasets button, or its row in the toolbar's
 * More actions while that is open, else (the strip has folded it and the menu is shut) the More
 * actions button that holds it (final review F10).
 */
export const datasetsFocusTarget = (root: Pick<Document, "getElementById"> = document): HTMLElement | null =>
  root.getElementById(DATASETS_BUTTON_ID) ?? root.getElementById(MORE_ACTIONS_BUTTON_ID);

/**
 * On a phone the Datasets Panel is in the sheet over the Scene, and a node framed behind it is not
 * seen: the sheet is lowered first (it has no lower height to rest at), keeping its tabs, and comes
 * up again on the same table, search and mark from the Datasets button. A row that cannot be shown
 * stays in the pane, which says why.
 */
const lowerTheSheet: NonNullable<DatasetRecordsTableProps["onShow"]> = (_row, _table, show, status) => {
  if (status.kind === "hiddenBy" || status.kind === "absent") {
    void show();
    return;
  }
  lowerPanels();
  datasetsFocusTarget()?.focus({ preventScroll: true });
  // The Scene measures its free area again once the sheet is gone: frame after that.
  void nextFrame()
    .then(nextFrame)
    .then(() => show());
};

/**
 * A Dataset's data in the drawer's pane (#202), beside its Shape: pick a kind and see its nodes as
 * a table, or a relation and see its links. Small here: the first 12 rows' height and 4 columns,
 * with the one search box. "Open in full" leads to the Dataset's page (#205) on the same table
 * and search.
 */
export const DatasetDataTab = ({ id, row }: { id: string; row: DatasetRowModel }) => {
  const view = useRecordsViewStore(recordsViewOf(row.sourceId));
  const { pickTable, setSearch, setMarked } = useRecordsViewStore.getState();
  const phone = useIsPhone();
  // Read once, for the picker and the table both.
  const records = useDatasetRecords(row.sourceId);
  const { kinds, relations, shown } = useTablesOf(records, view.table);
  const pageHref = shown ? recordsPageHref(row.sourceId, shown, view.search) : null;
  return (
    <div id={id} role="tabpanel" aria-label={RECORDS_COPY.tabData} data-dataset-data="" className="flex min-h-0 flex-col gap-2.5">
      <DatasetRecordsTable
        sourceId={row.sourceId}
        records={records}
        table={shown}
        variant="compact"
        // The pane shrinks the table alone when it is short: the picker, the summary and "Open in full" keep their height.
        className="contents"
        search={view.search}
        onSearchChange={(search) => setSearch(row.sourceId, search)}
        markedId={view.marked}
        onMarkedChange={(marked) => setMarked(row.sourceId, marked)}
        onShow={phone ? lowerTheSheet : undefined}
        lead={
          shown ? (
            <TableSelect
              kinds={kinds}
              relations={relations}
              value={shown}
              onPick={(table) => pickTable(row.sourceId, table)}
              className="w-[44%] shrink-0"
            />
          ) : undefined
        }
      />
      {pageHref === null ? null : (
        <div data-open-in-full="" className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <Button asChild variant="outline" size="sm" className="h-9 gap-1.5">
            <Link to={pageHref}>
              <Maximize2 aria-hidden="true" /> {RECORDS_COPY.openInFull}
            </Link>
          </Button>
          <span className="text-caption text-muted-foreground">
            {row.type === "Live" ? RECORDS_COPY.openInFullSaysLive : RECORDS_COPY.openInFullSays}
          </span>
        </div>
      )}
    </div>
  );
};
