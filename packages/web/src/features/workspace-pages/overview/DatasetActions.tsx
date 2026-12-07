import { Eye, EyeOff, Trash2 } from "lucide-react";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { removable, removeFromScene } from "@/features/datasets/drawer/DatasetRow";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { DATASETS_COPY, fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";
import { Button } from "@/shared/ui/primitives/button";

/** The drawer's eye, as the Datasets Panel does it: it switches the Dataset's load Query. */
const switchLoad = (row: DatasetRowModel): void => {
  const query = useNamedQueryStore.getState().queries.find((candidate) => candidate.id === row.loadQueryId);
  if (query) setLineEnabled(query, !row.loadEnabled);
};

/**
 * Hide (or Show) and Remove for one Dataset, on its card (#219): the same two acts as the Datasets
 * Panel's row, through the same code (`removeFromScene`, `removable`) and the same words. A Dataset
 * with no load Query has no Hide, and one `removable` refuses has no Remove, as in the Panel.
 */
export const DatasetActions = ({ row }: { row: DatasetRowModel }) => {
  const hideLabel = fillMessage(row.loadEnabled ? DATASETS_COPY.hide : DATASETS_COPY.show, { name: row.name });
  const removeLabel = fillMessage(DATASETS_COPY.remove, { name: row.name });
  return (
    <>
      {row.loadQueryId ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-dataset-hide=""
          aria-pressed={row.loadEnabled}
          aria-label={hideLabel}
          title={hideLabel}
          onClick={() => switchLoad(row)}
          className="max-sm:h-9"
        >
          {row.loadEnabled ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        </Button>
      ) : null}
      {removable(row) ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-dataset-remove=""
          aria-label={removeLabel}
          title={removeLabel}
          onClick={() => removeFromScene(row)}
          className="max-sm:h-9"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      ) : null}
    </>
  );
};
