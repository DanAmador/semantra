import { useMemo, useState } from "react";

import { useGraphEvents, useGraphStore } from "@/entities/brain/store";
import type { CommandEntity } from "@/entities/query/command/text";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";

/**
 * Maps graph nodes to search-friendly Entity objects, rebuilding only on
 * node add/drop/clear (not attribute changes like hover/selection). A burst of
 * structural events coalesces into one trailing rebuild via `useCoalescedCallback`.
 */
export const useGraphEntities = (): CommandEntity[] => {
  const brain = useGraphStore((s) => s.brain);
  const [revision, setRevision] = useState(0);
  const bumpRevision = useCoalescedCallback(() => setRevision((r) => r + 1));

  useGraphEvents({
    nodeAdded: () => bumpRevision(),
    nodeDropped: () => bumpRevision(),
    cleared: () => bumpRevision(),
  });

  return useMemo(() => {
    const next: CommandEntity[] = [];
    brain.graph.forEachNode((id, attrs) => {
      next.push({
        id,
        label: String(attrs?.label ?? id),
        type: attrs?.type ?? null,
      });
    });
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` bumps on graph events; it's a deliberate cache-bust so the memo recomputes when the mutable graphology store mutates in place (its value is unused inside the callback).
  }, [brain, revision]);
};
