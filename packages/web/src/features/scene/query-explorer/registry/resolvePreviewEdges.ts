import type { QueryListItem } from "./useQueryRegistry";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { previewEdgeKeysForQuery } from "@/features/scene/derivation/previewEdgeKeys";

/** Edge keys to co-highlight on row hover; thin wrapper over {@link previewEdgeKeysForQuery}, which holds the actual resolution rules. */
export const resolvePreviewEdgeKeys = (
  item: QueryListItem,
  brain: GraphologyBrain
): string[] => previewEdgeKeysForQuery(item.id, item.nodeIds, brain);
