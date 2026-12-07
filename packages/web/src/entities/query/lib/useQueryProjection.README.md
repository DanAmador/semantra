# Query Projections: The Panel Read Model

A **query projection** is a pure function that derives a value from the active query set — used to keep UI panels and toggles in sync with query state without duplicating data into parallel stores.

## The pattern

### 1. Define a pure projection (module-level)

```typescript
// entities/query/model/queryProjection.ts or *QueryStore.ts
import { whereQueries, anyQuery } from '@/entities/query/model/queryProjection';

// Subset of queries matching a predicate
export const selectInactiveLinkKinds = whereQueries(
  (q) => q.action === 'hide' && q.target === 'edges'
);

// Boolean flag: "is this query present?"
export const selectPruneOrphans = anyQuery(
  (q) => q.id === 'prune-orphans'
);
```

### 2. Subscribe reactively in a component

```typescript
// features/.../SomePanel.tsx
import { useQueryProjection } from '@/entities/query/lib/useQueryProjection';

export function SomePanel() {
  // Re-render ONLY when the projection value changes (content equality),
  // not on every unrelated query mutation.
  const inactiveLinkKinds = useQueryProjection(selectInactiveLinkKinds);
  const pruneOrphans = useQueryProjection(selectPruneOrphans);
  
  return (
    <>
      Inactive: {inactiveLinkKinds.join(', ')}
      Prune: {pruneOrphans ? 'on' : 'off'}
    </>
  );
}
```

### 3. Use imperatively where needed (e.g., derivation)

```typescript
// features/scene/derivation/useDerivationSync.ts
const queries = useNamedQueryStore.getState().queries;
const shouldPrune = selectPruneOrphans(queries); // call pure function directly
```

## Why this pattern?

- **Single source of truth:** The panel reads *directly from the query set*. No duplicate boolean in ontologyQueryStore. Panel and derivation can't disagree.
- **Reactive efficiency:** `useQueryProjection` uses `useShallow` (content equality), so the panel only re-renders when its specific projection changes. A selection stamp? A label toggle? If the inactive-kinds Set is unchanged, no re-render.
- **Footgun prevention:** Inline `useStore(s => freshSetSelector(s.queries))` without a memo causes thrashing; the hook makes that impossible — it owns reference stability via `useShallow`.
- **Composable:** Mix `whereQueries` and `anyQuery` to build complex projections. Chain them: `whereQueries(...).map(...)`.

## When to use

- Reading query-derived state in a component
- Rendering toggles/counters based on active queries
- Any `const X = useStore(s => querySelector(s.queries))` should become `useQueryProjection(querySelector)`

## Migration checklist

If you see `useNamedQueryStore((s) => mySelector(s.queries))` in a reactive context (component hook), migrate to:

1. Move `mySelector` to `entities/query/model/queryProjection.ts` or the relevant store module (use `whereQueries` / `anyQuery` combinators if possible).
2. Replace the hook with `useQueryProjection(mySelector)`.
3. Delete any hand-rolled memoization on the selector (single-slot memo pattern).

## Migrated (CU15)

- [`useActionBindings`](../../model/actionBindingSelectors.ts) — also deleted the single-slot memo in `selectActionBindings`
- [`useSelectionProjection`](projection/queryProjectionParams.ts)
- [`useSelectionProjections`](projection/queryProjectionParams.ts) — single-slot memo in `selectSelectionProjections` deleted earlier
