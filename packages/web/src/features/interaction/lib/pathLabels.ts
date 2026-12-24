import { toast } from "sonner";

import { isPathEndFieldUp, NO_PATH_TOAST_ID } from "./pathEndWait";

import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isPathQuery, isSelectionLayer } from "@/entities/query/model/queryLayer";
import { isUserQuery } from "@/entities/query/model/queryOrigin";
import type { QueryProjection } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * The Labels toggle (T, and the toolbar's Labels button): the labels on your paths.
 *
 * It only ever turns labels ON for paths, the layers that pick out a few nodes
 * (`queryLayer.ts`). It used to turn them on for every query you made, and a loaded Dataset or a
 * Grouping holds every node, so one press named the whole Scene.
 *
 * - Pressed while any of your queries shows labels (a path, a lookup that opened labelled, or a
 *   query an older press labelled).
 * - Pressing it then hides them all, so it is also the way back from a Scene full of labels.
 * - Pressing it with none showing labels your paths again, and nothing else.
 *
 * The selection is left alone: its labels are its own `label` action, the names of what you
 * clicked. A switched-off query is left alone too. Every change is an `upsert` of the query's
 * `labelsEnabled` (AGENTS.md: the query is the single lever; the derivation paints).
 */

const isOn = (query: NamedQuery): boolean => query.enabled !== false;

/** Your queries the toggle speaks for: user-made, switched on, and not the selection. */
const labelTargets = (queries: readonly NamedQuery[]): NamedQuery[] =>
  queries.filter((query) => isUserQuery(query) && isOn(query) && !isSelectionLayer(query));

/** Pressed state: any of your queries shows labels of its own. */
export const selectQueryLabelsShowing: QueryProjection<boolean> = (queries) =>
  labelTargets(queries).some((query) => query.labelsEnabled === true);

export const togglePathLabels = (): void => {
  const store = useNamedQueryStore.getState();
  const targets = labelTargets(store.queries);

  if (targets.some((query) => query.labelsEnabled === true)) {
    for (const query of targets) {
      if (query.labelsEnabled === true) store.upsert({ ...query, labelsEnabled: false });
    }
    return;
  }

  const paths = targets.filter(isPathQuery);
  if (paths.length === 0) {
    // While a path's end field is up it already says what to do.
    if (isPathEndFieldUp()) return;
    toast("No path to label yet: select two things (Shift-click adds one) and press P", { id: NO_PATH_TOAST_ID });
    return;
  }
  for (const query of paths) store.upsert({ ...query, labelsEnabled: true });
};
