import {
  communitiesFeature,
  composeBrain,
  createBrainCore,
  countsFeature,
  exportFeature,
  graphAccessFeature,
  ingestFeature,
  metricsFeature,
  pathfindingFeature,
  purgatoryFeature,
  searchFeature,
  subgraphFeature,
} from "@semantra/core";

import { uiExportFeature } from "./features/uiExport";
import { viewportFeature } from "./features/viewport";
import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  ForceGraphPayload,
  NodeSearchResult,
  RawGraphPayload,
} from "./graphologyBrain.types";

export type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  ForceGraphPayload,
  NodeSearchResult,
  RawGraphPayload,
};

export type GraphologyBrain = ReturnType<typeof createGraphologyBrain>;

export function createGraphologyBrain() {
  const core = createBrainCore<BrainNodeAttributes, BrainLinkAttributes>();

  return composeBrain(core, [
    countsFeature,
    searchFeature,
    purgatoryFeature,
    ingestFeature,
    pathfindingFeature,
    graphAccessFeature,
    exportFeature,
    uiExportFeature,
    viewportFeature,
    subgraphFeature,
    metricsFeature,
    communitiesFeature,
  ]);
}
