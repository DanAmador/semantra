import { fitPlaces, inferMapping, type GraphFile, type Mapping } from "@semantra/core";

import {
  isProofMapDataset,
  PROOF_MAP_MAPPING,
  type ImportedDataset,
} from "@/entities/query/lib/importedConnector/datasetGraph";
import { readyMappingThatRead } from "@/entities/query/lib/importedConnector/savedMappings";
import { mappingView } from "@/features/datasets/mapping/mappingView";

/**
 * What Reset re-reads a Dataset with: its files as a drop reads them, with the ready mapping that
 * read them (#141, #145) and the places these files have of the ones it names (#189), else as the
 * data suggests. The Mapping a Dataset's corrections are counted against. One of Your mappings
 * deleted since still counts (`readyMappingThatRead`, #196): the Dataset keeps the reading it had.
 */
export const resetMappingOf = (files: readonly GraphFile[], readWithId: string | null | undefined): Mapping => {
  // A Lean proof map is read as the exporter wrote it (#268): there is nothing to re-read or correct.
  if (isProofMapDataset({ files })) return PROOF_MAP_MAPPING;
  const ready = readWithId ? readyMappingThatRead(readWithId)?.mapping : undefined;
  return ready ? fitPlaces(ready, files) : inferMapping(files);
};

/** How many corrections a Dataset's Mapping holds, as the Mapping panel counts them (what Reset would undo). */
export const correctionCount = (dataset: ImportedDataset): number =>
  mappingView(dataset, resetMappingOf(dataset.files, dataset.readWith?.id)).changeCount;
