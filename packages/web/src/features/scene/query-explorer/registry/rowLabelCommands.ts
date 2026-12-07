import type { QueryListItem } from "./useQueryRegistry";

import { removeQueryAction } from "@/entities/query/command/actionBindingCommands";
import { collectQueryRefs } from "@/entities/query/model/collectQueryRefs";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import {
  effectiveLabelsEnabled,
  labelVisibilityChain,
} from "@/entities/query/model/queryLabelVisibility";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * Where a row's labels come from. Read off the underlying query, never off the row's
 * badge: a `labelsEnabled` binding and a `label`-action query BOTH render as
 * `type: "appearance", badge: "label"` (see useQueryRegistry's appearance lane), so
 * the badge cannot tell them apart — and they need opposite toggles. Routing the
 * first kind to `removeQueryAction` strips the query's real action (its `path`, its
 * `highlight`) while leaving `labelsEnabled` set, so the indicator never goes dark.
 *
 * - `flag`   — labels requested via the `T` toggle; turn off by clearing the flag.
 * - `action` — the query's own action *is* `label`; turn off by removing the action.
 * - `off`    — not soliciting labels (or not a top-level query we can toggle).
 */
type RowLabelSource = "flag" | "action" | "off";

const rowLabelSource = (
  item: QueryListItem,
  queries: readonly NamedQuery[]
): RowLabelSource => {
  const query = queries.find((q) => q.id === item.id);
  if (!query) return "off";
  if (query.labelsEnabled === true) return "flag";
  if (query.action === "label") return "action";
  return "off";
};

/**
 * "Are this row's labels actually on screen right now?" — it must both solicit labels
 * and survive the ancestor veto `useDerivationSync` applies via
 * {@link effectiveLabelsEnabled}. Reading only the row's own flag would light the
 * indicator for labels a disabled ancestor suppresses. Single source of truth for both
 * the per-row indicator and the toggle.
 */
export const isRowLabelActive = (
  item: QueryListItem,
  queries: NamedQuery[] = useNamedQueryStore.getState().queries
): boolean =>
  rowLabelSource(item, queries) !== "off" && effectiveLabelsEnabled(item.id, queries);

/** Toggles label legibility for one row, by whichever mechanism that row's labels came from. */
export const toggleRowLabel = (item: QueryListItem): void => {
  const namedStore = useNamedQueryStore.getState();
  const source = rowLabelSource(item, namedStore.queries);

  // A query whose own action IS `label` has no flag to clear; dropping the action is
  // the only way to turn it off, and re-enabling goes through the `off` branch below.
  if (source === "action") {
    removeQueryAction(item.id);
    return;
  }

  const sourceQuery = namedStore.queries.find((q) => q.id === item.id);
  if (!sourceQuery) return;
  // `source === "flag"` means labels are solicited, but an ancestor veto may still be
  // hiding them; in that case the click should lift the veto rather than clear the flag.
  const nextEnabled = !isRowLabelActive(item, namedStore.queries);
  namedStore.upsert({ ...sourceQuery, labelsEnabled: nextEnabled });

  // Turning a row on has to clear any ancestor veto, or the click is a silent no-op:
  // the binding is minted and then dropped by `useDerivationSync`'s gate. Clearing to
  // `undefined` (not `true`) leaves the ancestor un-vetoing without opting it in.
  if (!nextEnabled) return;
  for (const ancestor of labelVisibilityChain(sourceQuery.id, namedStore.queries)) {
    if (ancestor.id !== sourceQuery.id && ancestor.labelsEnabled === false) {
      namedStore.upsert({ ...ancestor, labelsEnabled: undefined });
    }
  }
};

/**
 * Compatibility fold for label rows minted before labels became an additional
 * binding on their logical query. We only remove an old row when nothing can
 * reference it, preserving the immutable-handle contract for saved queries.
 */
export const foldLegacyLabelRows = (
  queries: NamedQuery[] = useNamedQueryStore.getState().queries,
): void => {
  const byId = new Map(queries.map((query) => [query.id, query]));
  const foldable = queries.filter((query) => {
    if (
      query.action !== "label" ||
      !query.parentId ||
      query.origin === "system" ||
      query.transient ||
      !byId.has(query.parentId)
    ) {
      return false;
    }

    const resultId = resultIdForNamedQuery(query);
    const referenced = queries.some(
      (other) =>
        other.id !== query.id &&
        other.producer.kind === "pipeline" &&
        collectQueryRefs(other.producer.source, other.producer.effectors).has(resultId),
    );
    const isCompoundMember = queries.some(
      (other) =>
        other.producer.kind === "compound" &&
        other.producer.children.some((child) => child.id === query.id),
    );
    return !referenced && !isCompoundMember;
  });

  if (foldable.length === 0) return;

  const store = useNamedQueryStore.getState();
  const byParentId = new Map<string, NamedQuery[]>();
  for (const labelRow of foldable) {
    const siblings = byParentId.get(labelRow.parentId!) ?? [];
    siblings.push(labelRow);
    byParentId.set(labelRow.parentId!, siblings);
  }

  for (const [parentId, labelRows] of byParentId) {
    const parent = byId.get(parentId);
    if (!parent) continue;
    store.upsert({
      ...parent,
      labelsEnabled: labelRows.some((labelRow) => labelRow.enabled !== false),
    });
  }
  for (const labelRow of foldable) store.removeByHandle(labelRow.handle);
};
