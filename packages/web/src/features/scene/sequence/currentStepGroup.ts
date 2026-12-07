import type { GroupingSpec } from "@/entities/query/model/grouping";
import type { QuerySequence } from "@/entities/query/model/querySequence";

/**
 * The Group of the ordered Timeline's current step (ticket 128, R125-7 and R125-8): the top-level
 * Group whose label is the current Block's, while the outlined Grouping's first key is that
 * Timeline's steps (`order` over the same field, no fixed unit, and the Timeline's scope when it
 * has one). Null otherwise: no step stands, the Timeline is manual, or the Group by moved on. The
 * territory layer lights its regions. Presentation only, not a query.
 */
export const currentStepGroup = (
  sequence: QuerySequence | undefined,
  blockIndex: number | null,
  outline: { spec: GroupingSpec; groups: readonly { id: string; label: string; level: number }[] } | undefined
): string | null => {
  const order = sequence?.order;
  const block = blockIndex === null ? undefined : sequence?.blocks[blockIndex];
  const key = outline?.spec.keys[0];
  if (!order || !block || key?.kind !== "order" || key.field !== order.orderBy || key.unit !== undefined) return null;
  if (order.scope && JSON.stringify(order.scope) !== JSON.stringify(outline!.spec.scope)) return null;
  return outline!.groups.find((group) => group.level === 0 && group.label === block.label)?.id ?? null;
};
