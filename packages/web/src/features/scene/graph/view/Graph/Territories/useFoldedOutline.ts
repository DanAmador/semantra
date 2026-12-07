import { useMemo } from "react";

import { TERRITORY_MAX_GROUPS } from "./territoryField";

import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { isCommunitiesAlone } from "@/features/scene/derivation/fold/foldHierarchy";
import { foldedOutlineFor, groupNamer } from "@/features/scene/derivation/fold/foldOutline";
import { foldSourceOf } from "@/features/scene/derivation/fold/foldSource";
import { foldHierarchyOf, liveFoldOf } from "@/features/scene/derivation/fold/foldSync";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";

/**
 * The Outline Grouping as the territories draw it (ticket semantra/supernodes/045): while the live
 * line folds Communities, each folded Group is a region nested inside the Group the Scene draws
 * (`foldNestedOutline`), and a Group that opens shows its children's territories inside its own.
 * Any other Grouping, or no fold, is the result as it came. Only the territories read this; the
 * line's legend, hide list and colours keep the Groups they have.
 */
export const useFoldedOutline = (outline: GroupingResult | undefined): GroupingResult | undefined => {
  const brain = useGraphStore((state) => state.brain);
  const queries = useNamedQueryStore((state) => state.queries);
  return useMemo(() => {
    if (!outline) return outline;
    const live = liveFoldOf(queries);
    if (!live || !isCommunitiesAlone(live.spec.keys) || liveGroupingLine(queries)?.id !== outline.queryId) return outline;
    const { hierarchy } = foldHierarchyOf(brain, live.spec, queries);
    // Each nested region is one the GPU field must hold, and it holds TERRITORY_MAX_GROUPS.
    return foldedOutlineFor(outline, hierarchy, live.fold, groupNamer(foldSourceOf(brain), hierarchy), TERRITORY_MAX_GROUPS);
  }, [outline, brain, queries]);
};
