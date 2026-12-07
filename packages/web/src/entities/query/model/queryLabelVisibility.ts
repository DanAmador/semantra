import type { NamedQuery } from "./namedQuery";
import { isQueryFolder } from "./queryOrigin";

/**
 * The query itself followed by its label-visibility ancestors (via `parentId` chain,
 * falling back to Query folder membership), nearest first. Cycle-safe: the walk stops
 * at the first repeated id. Unknown ids yield an empty chain.
 */
export function labelVisibilityChain(
  queryId: string,
  queries: readonly NamedQuery[]
): NamedQuery[] {
  const byId = new Map<string, NamedQuery>();
  const folderOf = new Map<string, string>();
  for (const q of queries) {
    byId.set(q.id, q);
    if (q.producer.kind === "compound" && isQueryFolder(q)) {
      for (const child of q.producer.children) {
        // First folder wins if a query is (unexpectedly) referenced by more
        // than one folder — deterministic, and irrelevant in the common case.
        if (!folderOf.has(child.id)) {
          folderOf.set(child.id, q.id);
        }
      }
    }
  }

  const chain: NamedQuery[] = [];
  const visited = new Set<string>();
  let currentId: string | undefined = queryId;

  while (currentId !== undefined) {
    // Cycle detected — stop walking.
    if (visited.has(currentId)) break;
    visited.add(currentId);

    const current = byId.get(currentId);
    if (!current) break;
    chain.push(current);

    const explicitParentId = current.parentId;
    const folderId = folderOf.get(currentId);

    // Prefer the explicit parentId link (canonical provenance); fall back to folder membership.
    currentId = explicitParentId ?? folderId;
  }

  return chain;
}

// A query's labels are visible only when its own `labelsEnabled` and every ancestor's
// are not `false`. Deliberately ignores the global master (`labelStore.showLabels`),
// applied downstream by the reconciler.
export function effectiveLabelsEnabled(
  queryId: string,
  queries: readonly NamedQuery[]
): boolean {
  return labelVisibilityChain(queryId, queries).every(
    (query) => query.labelsEnabled !== false
  );
}
