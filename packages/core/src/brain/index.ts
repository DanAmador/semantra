import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../semanticBrain.types";

import { composeBrain } from "./compose";
import { createBrainCore } from "./core";
import { countsFeature } from "./features/counts";
import { exportFeature } from "./features/export";
import { graphAccessFeature } from "./features/graphAccess";
import { ingestFeature } from "./features/ingest";
import { pathfindingFeature } from "./features/pathfinding";
import { purgatoryFeature } from "./features/purgatory";
import { searchFeature } from "./features/search";
import { subgraphFeature } from "./features/subgraph";

export type SemanticBrainAPI<
  N extends SemanticNodeAttributes = SemanticNodeAttributes,
  L extends SemanticLinkAttributes = SemanticLinkAttributes
> = ReturnType<typeof createSemanticBrain<N, L>>;

export function createSemanticBrain<
  N extends SemanticNodeAttributes = SemanticNodeAttributes,
  L extends SemanticLinkAttributes = SemanticLinkAttributes
>() {
  const core = createBrainCore<N, L>();

  return composeBrain(core, [
    countsFeature,
    searchFeature,
    purgatoryFeature,
    ingestFeature,
    pathfindingFeature,
    graphAccessFeature,
    exportFeature,
    subgraphFeature,
  ]);
}

export { createBrainCore } from "./core";
export { composeBrain } from "./compose";
export * from "./core/types";
