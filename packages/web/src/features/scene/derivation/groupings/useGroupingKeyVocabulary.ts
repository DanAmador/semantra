import { useMemo, useState } from "react";

import { groupingVocabularyFor } from "./activeGroupings";

import { useGraphEvents, useGraphStore } from "@/entities/brain/store";
import type { GroupingKeyVocabulary } from "@/entities/query/model/grouping";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";

/**
 * The keys a `group by` Grouping can use on the scene's data, for the palette's parser
 * context. Re-read only when nodes or links come or go (a burst coalesces into one), and the
 * value itself is cached per topology version, so the object stays the same while the user
 * types: the parser context's identity is load-bearing for its caches.
 */
export const useGroupingKeyVocabulary = (): GroupingKeyVocabulary => {
  const brain = useGraphStore((state) => state.brain);
  const [revision, setRevision] = useState(0);
  const bump = useCoalescedCallback(() => setRevision((current) => current + 1));
  useGraphEvents({
    nodeAdded: bump,
    nodeDropped: bump,
    edgeAdded: bump,
    edgeDropped: bump,
    cleared: bump,
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is the cache-bust for the mutable graph; its value is unused.
  return useMemo(() => groupingVocabularyFor(brain), [brain, revision]);
};
