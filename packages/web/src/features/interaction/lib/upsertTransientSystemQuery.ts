import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import type { Source } from "@/entities/query/model/derivedQuery";
import { uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

export interface TransientSystemQuerySpec {
  id: string;
  /** Pre-slugified handle base; reused when the query already exists. */
  slugBase: string;
  label: string;
  action: NamedQuery["action"];
  target: NamedQuery["target"];
  enabled: boolean;
  source: Source;
}

/**
 * Upsert a transient, system-origin pipeline query, the idiom shared by the
 * collapse/expand/cleanup/prune actions. Reuses the existing query's handle when
 * present, else mints one from `slugBase`; re-reads `getState()` each call so later slugs in the same pass see already-claimed handles.
 */
export const upsertTransientSystemQuery = ({
  id,
  slugBase,
  label,
  action,
  target,
  enabled,
  source,
}: TransientSystemQuerySpec): void => {
  const store = useNamedQueryStore.getState();
  const existing = store.queries.find((query) => query.id === id);
  const handle = existing?.handle ?? uniqueHandle(slugBase, queryHandleSet(store.queries));
  store.upsert({
    id,
    handle,
    label,
    origin: "system",
    transient: true,
    action,
    target,
    enabled,
    producer: { kind: "pipeline", source, effectors: [] },
  });
};
