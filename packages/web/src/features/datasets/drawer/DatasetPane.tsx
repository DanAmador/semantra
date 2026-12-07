import { useId, type CSSProperties, type ReactNode } from "react";

import { DatasetDetails } from "./DatasetDetails";
import { DropNote } from "./DatasetRow";
import { rowMetaLabel, type DatasetRowModel } from "./datasetRows";
import { DATASETS_COPY, fillMessage } from "./datasetsCopy";
import { PaneFrame } from "./PaneFrame";
import type { PanePlacement } from "./panePlacement";
import { useDatasetRowDrop } from "./useDatasetRowDrop";

import { DatasetDataTab } from "@/features/datasets/records/DatasetDataTab";
import { RECORDS_COPY } from "@/features/datasets/records/recordsCopy";
import { useRecordsViewStore } from "@/features/datasets/records/recordsViewStore";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";

/** One way of looking at a Dataset in its pane. */
export interface DatasetPaneTab {
  id: string;
  label: string;
  /** `panelId` goes on its outermost element: the tab that shows it names it. */
  render: (row: DatasetRowModel, panelId: string) => ReactNode;
}

/** The pane's Shape tab, where the Mapping panel is: a Dataset's page opens it there (#205). */
export const SHAPE_PANE_TAB = "shape";

/**
 * A Dataset pane's tabs, in order. Shape: the Blueprint map and the sentences. Data (#202): a
 * kind's nodes or a relation's links as a table. The tabs show once there is more than one.
 */
const DATASET_PANE_TABS: readonly DatasetPaneTab[] = [
  { id: SHAPE_PANE_TAB, label: DATASETS_COPY.tabShape, render: (row, panelId) => <DatasetDetails id={panelId} row={row} /> },
  { id: "data", label: RECORDS_COPY.tabData, render: (row, panelId) => <DatasetDataTab id={panelId} row={row} /> },
];

/**
 * A Dataset in the drawer's pane (#195): what the open row showed before, with room for its
 * Blueprint map. It says what read the Dataset and its counts, then its shape: its stacked files,
 * what it can do, the relation map and the sentences, each of them a correction (`DatasetDetails`,
 * `MappingPanel`). Its second tab is its data: the table of a kind or a relation (`DatasetDataTab`,
 * #202). Files dropped on an imported Dataset's pane stack onto it, as they do on its
 * row: the file list says "Drop a file here to stack it", and the pane is where that list is.
 */
export const DatasetPane = ({
  row,
  placement,
  frame,
  tall,
  onCloseDrawer,
  tabs = DATASET_PANE_TABS,
}: {
  row: DatasetRowModel;
  placement: PanePlacement;
  frame: CSSProperties | undefined;
  tall: boolean;
  onCloseDrawer: () => void;
  tabs?: readonly DatasetPaneTab[];
}) => {
  // The tab last picked for this Dataset, so its data is still showing after Shape and back, or
  // after the drawer closed and opened again (#202).
  const picked = useRecordsViewStore((state) => state.views[row.sourceId]?.paneTab ?? null);
  const setPicked = (id: string) => useRecordsViewStore.getState().pickPaneTab(row.sourceId, id);
  const tab = tabs.find((candidate) => candidate.id === picked) ?? tabs[0]!;
  const panelId = useId();
  const drop = useDatasetRowDrop(row);
  return (
    <PaneFrame
      placement={placement}
      // A Live dataset has no files to stack onto, so its pane leaves a drop to the Scene.
      drop={row.datasetId ? { handlers: drop.dropHandlers, hot: drop.over } : undefined}
      lead={drop.note ? <div className="-mx-2"><DropNote note={drop.note} onDismiss={drop.dismissNote} /></div> : undefined}
      frame={frame}
      tall={tall}
      label={fillMessage(DATASETS_COPY.paneLabel, { name: row.name })}
      name={row.name}
      faceName={DATASETS_COPY.faceScene}
      face="scene"
      eyebrow={DATASETS_COPY.paneEyebrow}
      about={<span className="font-mono text-xs">{rowMetaLabel(row)}</span>}
      tabs={
        tabs.length > 1 ? (
          <Tabs value={tab.id} onValueChange={setPicked} className="mt-2.5">
            <TabsList aria-label={fillMessage(DATASETS_COPY.paneTabs, { name: row.name })} className="h-8 p-0.5">
              {tabs.map((candidate) => (
                <TabsTrigger key={candidate.id} value={candidate.id} aria-controls={panelId} className="h-7 px-3 text-caption">
                  {candidate.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : undefined
      }
      onCloseDrawer={onCloseDrawer}
    >
      {tab.render(row, panelId)}
    </PaneFrame>
  );
};
