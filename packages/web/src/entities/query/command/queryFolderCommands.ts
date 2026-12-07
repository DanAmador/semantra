import { generateUUID } from "@semantra/core";

import { useNamedQueryStore } from "../store/namedQueryStore";

import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import {
  byQueryResult,
} from "@/entities/query/model/derivedQuery";
import {
  type CompoundProducer,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import { isQueryFolder, QUERY_FOLDER_ROLE, queryRole } from "@/entities/query/model/queryOrigin";
import { nextHandle } from "@/features/scene/query-explorer/builder/utils";

/**
 * Query folder commands over `namedQueryStore`. A Query folder is a Query that bundles other
 * Queries so they can be switched and ordered together in the query list: a NamedQuery whose
 * producer is `{ kind: "compound", op: "union", children }`; each child is a thin reference
 * pipeline (`byQueryResult(child.id)`), never a copy, so editing a child updates the folder with nothing to reconcile.
 */

// Stored id and handle prefixes. Their "group" is a legacy name, kept so every save has one format.
const FOLDER_ID_PREFIX = "group:";
const REFERENCE_ID_PREFIX = "group-ref:";
const REFERENCE_HANDLE_PREFIX = "autogen_groupref_";

/** The roles a query may have to go in a Query folder. */
const FOLDERABLE_ROLES = new Set(["structural", "selection"]);

const isFolderableRole = (query: NamedQuery): boolean =>
  FOLDERABLE_ROLES.has(queryRole(query));

/** A thin reference child: a pipeline whose only source is the child's result. */
const referenceChild = (child: NamedQuery): NamedQuery => ({
  id: `${REFERENCE_ID_PREFIX}${child.id}`,
  handle: `${REFERENCE_HANDLE_PREFIX}${child.id.replace(/[^a-zA-Z0-9]/g, "")}`,
  producer: {
    kind: "pipeline",
    // Keys on queryId, not handle, so a rename/edit of the child never breaks the reference.
    source: byQueryResult(child.id),
    effectors: [],
  },
  origin: "system",
  transient: true,
});

/** Collect the ids reachable as descendants of `rootId` via `parentId` links. */
const descendantIds = (queries: NamedQuery[], rootId: string): Set<string> => {
  const childrenOf = new Map<string, string[]>();
  for (const q of queries) {
    if (!q.parentId) continue;
    const list = childrenOf.get(q.parentId) ?? [];
    list.push(q.id);
    childrenOf.set(q.parentId, list);
  }
  const out = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const childId of childrenOf.get(cur) ?? []) {
      if (out.has(childId)) continue;
      out.add(childId);
      stack.push(childId);
    }
  }
  return out;
};

/**
 * Puts `draggedId` in a Query folder with `targetId`: appends it as a reference child if the
 * target is already a folder, else mints a fresh folder holding both. Returns the folder id,
 * or `null` if rejected (self-drop, a role that can't go in a folder, or a cycle).
 */
export const addToQueryFolder = (
  targetId: string,
  draggedId: string
): string | null => {
  // Self-drop.
  if (targetId === draggedId) return null;

  const store = useNamedQueryStore.getState();
  const queries = store.queries;
  const target = queries.find((q) => q.id === targetId);
  const dragged = queries.find((q) => q.id === draggedId);
  if (!target || !dragged) return null;

  // The dragged query must be a folderable role (structural/selection); a folder can't be dragged.
  if (!isFolderableRole(dragged)) return null;

  const targetIsFolder = isQueryFolder(target);

  // Cycle guard: never drop a query into one of its own descendants.
  if (descendantIds(queries, draggedId).has(targetId)) return null;

  if (targetIsFolder) {
    if (target.producer.kind !== "compound") return null;
    // Already a child of this folder → nothing to do, but a valid no-op.
    const alreadyChild = dragged.parentId === target.id;
    const nextChildren = alreadyChild
      ? target.producer.children
      : [...target.producer.children, referenceChild(dragged)];
    // `setAll`, not `upsert`: upsert short-circuits parentId-only changes since
    // parentId isn't part of the store's `sameQuery` identity.
    const next = queries.map((q) => {
      if (q.id === target.id) {
        return { ...q, producer: { ...target.producer, children: nextChildren } };
      }
      if (q.id === dragged.id) return { ...q, parentId: target.id };
      return q;
    });
    store.setAll(next);
    return target.id;
  }

  // The target must also be folderable to seed a new folder with it.
  if (!isFolderableRole(target)) return null;

  const folderId = `${FOLDER_ID_PREFIX}${generateUUID()}`;
  const taken = queryHandleSet(queries);
  // A folder saved before the rename keeps its `group-<n>` handle; handles never change.
  const handle = nextHandle(taken, "folder");
  // `folder-<n>` → `Folder <n>` label, sharing the same ordinal.
  const ordinal = handle.slice(handle.indexOf("-") + 1);

  const producer: CompoundProducer = {
    kind: "compound",
    op: "union",
    children: [referenceChild(target), referenceChild(dragged)],
  };
  const folder: NamedQuery = {
    id: folderId,
    handle,
    label: `Folder ${ordinal}`,
    role: QUERY_FOLDER_ROLE,
    origin: "user",
    producer,
  };
  // Set parentId on both members and append the folder in one setAll (see upsert note above).
  const next = queries.map((q) =>
    q.id === target.id || q.id === dragged.id ? { ...q, parentId: folderId } : q
  );
  next.push(folder);
  store.setAll(next);
  return folderId;
};

/**
 * Dissolve a Query folder: clear its children's `parentId`, then remove the folder
 * NamedQuery (and its action binding, which lives on the same NamedQuery id).
 * No-op (returns `false`) when `folderId` is not a Query folder.
 */
export const dissolveQueryFolder = (folderId: string): boolean => {
  const store = useNamedQueryStore.getState();
  const folder = store.queries.find((q) => q.id === folderId);
  if (!folder || !isQueryFolder(folder)) return false;

  // Clear children parentId and drop the folder in one setAll; upsert would short-circuit a parentId-only edit.
  const next = store.queries
    .filter((q) => q.id !== folderId)
    .map((q) => {
      if (q.parentId !== folderId) return q;
      const { parentId: _drop, ...rest } = q;
      return rest;
    });
  store.setAll(next);
  return true;
};

/**
 * Persists a "before/after" sibling drop by reordering `queries` so the given ids
 * appear in `orderedIds` order (the provenance forest reads first-seen order). Ids
 * not present are ignored; siblings omitted from `orderedIds` keep their relative position.
 */
export const reorderSiblings = (
  parentId: string | null,
  orderedIds: string[]
): void => {
  const store = useNamedQueryStore.getState();
  const queries = store.queries;

  const normalizedParent = parentId ?? undefined;
  const isSibling = (q: NamedQuery) => (q.parentId ?? undefined) === normalizedParent;

  const orderIndex = new Map<string, number>();
  orderedIds.forEach((id, idx) => orderIndex.set(id, idx));

  // Reorder only sibling entries in-place; non-sibling rows keep their absolute slots.
  const siblingSlots: number[] = [];
  const siblings: NamedQuery[] = [];
  queries.forEach((q, idx) => {
    if (isSibling(q)) {
      siblingSlots.push(idx);
      siblings.push(q);
    }
  });
  if (siblings.length === 0) return;

  const sortedSiblings = siblings
    .map((q, i) => ({ q, i }))
    .sort((a, b) => {
      const ai = orderIndex.has(a.q.id) ? orderIndex.get(a.q.id)! : Infinity;
      const bi = orderIndex.has(b.q.id) ? orderIndex.get(b.q.id)! : Infinity;
      if (ai !== bi) return ai - bi;
      // Stable for entries outside `orderedIds`: keep original relative order.
      return a.i - b.i;
    })
    .map(({ q }) => q);

  // Unchanged → skip the store write.
  if (sortedSiblings.every((q, i) => q === siblings[i])) return;

  const next = queries.slice();
  siblingSlots.forEach((slot, i) => {
    next[slot] = sortedSiblings[i]!;
  });
  store.setAll(next);
};
