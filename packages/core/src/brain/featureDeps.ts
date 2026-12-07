import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../semanticBrain.types";

import type { CountsFeatureAPI } from "./features/counts";
import type { ExportFeatureAPI } from "./features/export";
import type { GraphAccessFeatureAPI } from "./features/graphAccess";
import type { IngestFeatureAPI } from "./features/ingest";
import type { PathfindingFeatureAPI } from "./features/pathfinding";
import type { PurgatoryFeatureAPI } from "./features/purgatory";
import type { SearchFeatureAPI } from "./features/search";

export type BrainFeatureDeps<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> = Partial<CountsFeatureAPI> &
  Partial<SearchFeatureAPI<N>> &
  Partial<PurgatoryFeatureAPI<L>> &
  Partial<IngestFeatureAPI<N, L>> &
  Partial<PathfindingFeatureAPI> &
  Partial<GraphAccessFeatureAPI<N, L>> &
  Partial<ExportFeatureAPI<N, L>> & {
    searchNodesWithContext?: (
      query: string,
      context: { coMentions?: string[]; textChunk?: string; type?: string },
      options?: { limit?: number; minSimilarity?: number }
    ) => Promise<Array<{ node: { id: string; label?: string }; similarity: number }>>;
  };
