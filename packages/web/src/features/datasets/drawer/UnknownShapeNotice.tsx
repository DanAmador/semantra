import { useState } from "react";

import { DATASETS_COPY, fillMessage, fillPlural } from "./datasetsCopy";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { SaveMapping } from "@/features/datasets/mapping/SaveMapping";

/**
 * The notice on the row of a Dataset whose shape nothing fit (#195). Its files were read first, as
 * the data suggests, like any unknown file; the notice says so and offers to save the sentences as
 * one of Your mappings, so the next file like it is read the same way. It goes once the Dataset was
 * read with a mapping: the one just saved, then named on the row.
 *
 * It asks what read the files, not what shape they have: nothing read them but inference
 * (`readWith` is null), and nobody asked for that. So a file with a Connector's keys that the
 * Connector read no node from gets the notice, and a Dataset a person chose to read fresh (#145,
 * `readFresh`) gets none: a Connector or mapping reads its files, so nothing is missing.
 */
export const UnknownShapeNotice = ({ datasetId }: { datasetId: string }) => {
  const dataset = useImportedDatasetStore((state) => state.datasets.get(datasetId));
  const [failed, setFailed] = useState<string | null>(null);
  if (!dataset || dataset.readWith !== null || dataset.readFresh) return null;
  return (
    <div
      data-unknown-shape=""
      role="group"
      aria-label={DATASETS_COPY.unknownLabel}
      className="mx-2 mb-2 rounded-[10px] border border-foreground/20 bg-background/70 px-3 py-2.5 text-caption leading-snug"
    >
      <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        {/* The one signal mark that says "this needs you". */}
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-ring" />
        {DATASETS_COPY.unknownTitle}
      </p>
      <p className="mt-1 text-muted-foreground">
        {fillMessage(DATASETS_COPY.unknownBody, {
          kinds: fillPlural(DATASETS_COPY.unknownKinds, dataset.blueprint.kinds.length),
          relations: fillPlural(DATASETS_COPY.unknownRelations, dataset.blueprint.relations.length),
        })}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <SaveMapping dataset={dataset} primary onDone={(message, done) => setFailed(done ? null : message)} />
      </div>
      {failed ? (
        <p role="alert" className="mt-1.5 text-destructive">
          {failed}
        </p>
      ) : null}
    </div>
  );
};
