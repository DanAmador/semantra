import type { Blueprint } from "@semantra/core";
import { useMemo } from "react";

import { workspaceOverview, type DatasetCardModel, type WorkspaceOverviewModel } from "./overviewModel";

import { sceneBlueprintOf } from "@/entities/blueprint/sceneBlueprint";
import { useGraphStore } from "@/entities/brain/store";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetRows, type DatasetType } from "@/features/datasets/drawer/datasetRows";
import { datasetCapabilities } from "@/features/datasets/library/capabilities";
import { useLibraryGroups } from "@/features/datasets/library/libraryEntries";
import { sampleGraphForSourceName } from "@/features/datasets/model/sampleGraphs";

const isBundledSample = (datasetName: string): boolean => sampleGraphForSourceName(datasetName) !== undefined;

/**
 * The Workspace overview, live (#204): read from the Scene's own stores while the Scene stays
 * mounted behind the page, and recomputed when a Dataset, a Query, a Timeline or the Scene's
 * index changes. Read only.
 */
export const useWorkspaceOverview = (): WorkspaceOverviewModel => {
  const rows = useDatasetRows();
  const sources = useSceneDataSourceStore((state) => state.attachedSources);
  const imported = useImportedDatasetStore((state) => state.datasets);
  const brain = useGraphStore((state) => state.brain);
  // Set once per ingest with the links' index, so it stands for both.
  const sourceIndex = useGraphStore((state) => state.sourceIndex);
  const queries = useNamedQueryStore((state) => state.queries);
  const sequences = useSequenceStore((state) => state.sequences);
  const library = useLibraryGroups();

  // Only the Datasets that keep no Blueprint of their own are read off the Scene.
  const blueprints = useMemo(() => {
    // Through the Blueprint door's own reading of the Scene (`getDatasetBlueprint`), worked out once
    // per landed fetch or removal.
    const fromScene = new Map<string, Blueprint>();
    for (const row of rows) {
      if (row.datasetId && imported.has(row.datasetId)) continue;
      const blueprint = sceneBlueprintOf(brain, sourceIndex, row.sourceId);
      if (blueprint) fromScene.set(row.sourceId, blueprint);
    }
    return fromScene;
  }, [rows, imported, brain, sourceIndex]);

  return useMemo(
    () =>
      workspaceOverview({
        rows,
        sources,
        imported,
        sceneBlueprints: blueprints,
        library,
        capabilitiesOf: datasetCapabilities,
        isBundledSample,
        queries,
        sequences,
      }),
    [rows, sources, imported, blueprints, library, queries, sequences],
  );
};

/** One line of the Dataset page's Switch menu: enough to name it, colour it and open it. */
export interface DatasetChoice {
  sourceId: string;
  name: string;
  tone: string;
  type: DatasetType;
  nodes: number;
}

/**
 * One Dataset's page (#219): its full card, with the Blueprint read off the Scene for that
 * Dataset alone, and a light line for each of the others (the Switch menu), whose Blueprints are
 * never worked out. `card` is undefined when the Scene holds no Dataset of that id.
 */
export const useDatasetPage = (sourceId: string): { card: DatasetCardModel | undefined; choices: DatasetChoice[] } => {
  const rows = useDatasetRows();
  const sources = useSceneDataSourceStore((state) => state.attachedSources);
  const imported = useImportedDatasetStore((state) => state.datasets);
  const brain = useGraphStore((state) => state.brain);
  const sourceIndex = useGraphStore((state) => state.sourceIndex);
  const library = useLibraryGroups();

  const sceneBlueprints = useMemo(() => {
    const fromScene = new Map<string, Blueprint>();
    const row = rows.find((candidate) => candidate.sourceId === sourceId);
    if (row && !(row.datasetId && imported.has(row.datasetId))) {
      const blueprint = sceneBlueprintOf(brain, sourceIndex, sourceId);
      if (blueprint) fromScene.set(sourceId, blueprint);
    }
    return fromScene;
  }, [rows, imported, brain, sourceIndex, sourceId]);

  return useMemo(() => {
    const model = workspaceOverview({
      rows,
      sources,
      imported,
      sceneBlueprints,
      library,
      capabilitiesOf: datasetCapabilities,
      isBundledSample,
      queries: [],
      sequences: [],
    });
    return {
      card: model.datasets.find((dataset) => dataset.sourceId === sourceId),
      choices: model.datasets.map(({ sourceId: id, name, tone, type, counts }) => ({
        sourceId: id,
        name,
        tone,
        type,
        nodes: counts.nodes,
      })),
    };
  }, [rows, sources, imported, sceneBlueprints, library, sourceId]);
};
