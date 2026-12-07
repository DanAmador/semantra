import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const pinQuery = (ids: readonly string[]): NamedQuery => {
  const store = useNamedQueryStore.getState();
  const ordinal = Date.now().toString(36);
  return {
    id: `pin:${ordinal}`,
    handle: uniqueHandle(`pinned_${slugifyHandle(ids.join("_"))}`, queryHandleSet(store.queries)),
    label: `Pinned nodes (${ids.length})`,
    role: "selection",
    origin: "user",
    action: "pin",
    target: "nodes",
    enabled: true,
    producer: { kind: "pipeline", source: byId(ids), effectors: [] },
  };
};

/** Persist a user decision as a query. Derivation is the sole isPinned writer. */
export const pinNodes = (ids: Iterable<string>): void => {
  const uniqueIds = Array.from(new Set(ids)).sort();
  if (uniqueIds.length === 0) return;
  useNamedQueryStore.getState().upsert(pinQuery(uniqueIds));
};

/** Remove ids from every pin query, deleting an emptied query. */
export const unpinNodes = (ids: Iterable<string>): void => {
  const remove = new Set(ids);
  const store = useNamedQueryStore.getState();
  for (const query of store.queries) {
    if (query.action !== "pin" || query.producer.kind !== "pipeline") continue;
    if (query.producer.source.kind !== "byId") continue;
    const nextIds = query.producer.source.ids.filter((id) => !remove.has(id));
    if (nextIds.length === query.producer.source.ids.length) continue;
    if (nextIds.length === 0) store.removeByHandle(query.handle);
    else store.upsert({ ...query, producer: { ...query.producer, source: byId(nextIds) } });
  }
};

export const areNodesPinned = (ids: Iterable<string>): boolean => {
  const requested = new Set(ids);
  if (requested.size === 0) return false;
  const pinned = new Set<string>();
  for (const query of useNamedQueryStore.getState().queries) {
    if (query.action !== "pin" || query.enabled === false || query.producer.kind !== "pipeline") continue;
    if (query.producer.source.kind !== "byId") continue;
    query.producer.source.ids.forEach((id) => pinned.add(id));
  }
  return Array.from(requested).every((id) => pinned.has(id));
};
