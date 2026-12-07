import { useShallow } from "zustand/react/shallow";

import type { QueryProjection } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

export type { QueryProjection } from "@/entities/query/model/queryProjection";

/**
 * Single read path for "the UI = f(queries)": derives a value from the active query
 * set with content equality (`useShallow`), so consumers re-render only when their
 * own projection actually changes, not on every unrelated query mutation.
 */
export function useQueryProjection<T>(project: QueryProjection<T>): T {
  return useNamedQueryStore(useShallow((s) => project(s.queries)));
}
