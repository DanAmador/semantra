import { toast } from "sonner";

import { DATASETS_COPY } from "@/features/datasets/drawer/datasetsCopy";
import type { ImportedGraph } from "@/features/datasets/model/importGraph";

/**
 * What an import says to the person (quiet-scene 130): nothing, unless something went wrong. The
 * Scene's "Added N nodes" chip is the one message of a successful import, and the Datasets list shows
 * the new Dataset where the person is. The one exception is a re-read that dropped the corrections
 * made to a Dataset, which is news the chip does not carry, so it is told as a warning.
 * (Errors are the import job's row and are never announced here.)
 */
export const announceImported = (imported: readonly ImportedGraph[]): void => {
  for (const graph of imported) {
    if (graph.correctionsDropped) {
      toast.warning(`Read ${graph.sourceName} again`, { description: DATASETS_COPY.correctionsDropped });
    }
  }
};
