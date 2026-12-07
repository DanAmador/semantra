import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";

/** How many Datasets the Workspace menu names. */
const NAMED = 2;

export interface CardDatasets {
  shown: { sourceId: string; name: string; live: boolean }[];
}

/** The Datasets that have nodes in the Scene, in arrival order: the first two. */
export const cardDatasets = (rows: readonly DatasetRowModel[]): CardDatasets => {
  const inScene = rows.filter((row) => row.nodeCount > 0);
  return {
    shown: inScene
      .slice(0, NAMED)
      .map((row) => ({ sourceId: row.sourceId, name: row.name, live: row.type === "Live" })),
  };
};
