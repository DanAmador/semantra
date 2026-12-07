import {
  clampProjectionHops,
  getDefaultProjectionHops,
  type ProjectionMode,
} from "./projectionBounds";

import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

export type SelectionProjectionMode = ProjectionMode;

/**
 * `target` extends dim/hide beyond the resolved set itself: `"set"` (default) dims
 * the resolved/grown set, `"complement"` dims everything outside it (spotlight focus).
 * Optional so existing callers/serialized params without `target` keep their old meaning.
 */
export type SelectionProjectionTarget = "set" | "complement";

export interface SelectionProjection {
  mode: SelectionProjectionMode;
  hops: number;
  target?: SelectionProjectionTarget;
}

type SelectionProjectionParams = NonNullable<NamedQuery["params"]> & {
  mode?: ProjectionMode;
  hops?: number;
  target?: SelectionProjectionTarget;
};

const EMPTY_SELECTION_PROJECTIONS: Record<string, SelectionProjection> =
  Object.freeze({});

const isProjectionMode = (value: unknown): value is Exclude<ProjectionMode, "off"> =>
  value === "dim" || value === "hide";

const withoutProjectionParams = (
  params: NamedQuery["params"]
): NamedQuery["params"] => {
  if (!params) return undefined;
  const next = { ...params } as NonNullable<NamedQuery["params"]> & {
    target?: SelectionProjectionTarget;
  };
  delete next.mode;
  delete next.hops;
  delete next.target;
  return Object.keys(next).length === 0 ? undefined : next;
};

const selectSelectionProjections = (
  queries: readonly NamedQuery[]
): Record<string, SelectionProjection> => {
  const result: Record<string, SelectionProjection> = {};
  for (const q of queries) {
    const params = q.params as SelectionProjectionParams | undefined;
    if (isProjectionMode(params?.mode)) {
      result[q.id] = {
        mode: params.mode,
        hops: clampProjectionHops(params.hops ?? getDefaultProjectionHops()),
        target: params.target === "complement" ? "complement" : "set",
      };
    }
  }

  return Object.keys(result).length === 0 ? EMPTY_SELECTION_PROJECTIONS : result;
};

const selectSelectionProjectionFor =
  (queryId: string) =>
  (queries: readonly NamedQuery[]): SelectionProjection | undefined =>
    selectSelectionProjections(queries)[queryId];

export const useSelectionProjection = (
  queryId: string
): SelectionProjection | undefined =>
  useQueryProjection(selectSelectionProjectionFor(queryId));

export const useSelectionProjections = (): Record<string, SelectionProjection> =>
  useQueryProjection(selectSelectionProjections);

export const setSelectionProjectionMode = (
  queryId: string,
  mode: SelectionProjectionMode
) => {
  const namedStore = useNamedQueryStore.getState();
  const q = namedStore.queries.find((query) => query.id === queryId);
  if (!q) return;

  if (mode === "off") {
    namedStore.upsert({ ...q, params: withoutProjectionParams(q.params) });
    return;
  }

  namedStore.updateParams(queryId, {
    mode,
    hops: q.params?.hops ?? getDefaultProjectionHops(),
  });
};

export const setSelectionProjectionHops = (queryId: string, hops: number) => {
  const namedStore = useNamedQueryStore.getState();
  const q = namedStore.queries.find((query) => query.id === queryId);
  const params = q?.params as SelectionProjectionParams | undefined;
  if (!q || !isProjectionMode(params?.mode)) return;

  namedStore.updateParams(queryId, {
    hops: clampProjectionHops(hops),
  });
};
