# @semantra/core

The **framework-free domain core**. Everything the graph "means" — schemas, the brain,
graph normalization, IDs — lives here, with **no React or DOM imports permitted**. Web and
server both depend on it; it depends on neither. Keep it that way: a `document`/`window`/React
import in this package is a bug.

## Build-first rule

Consumers resolve this package from **`dist/`** (see `exports` below), not from `src/`. On a
fresh checkout you must build core before the web/server typecheck or tests will pass:

```
pnpm --filter @semantra/core build     # rm -rf dist && tsc -p tsconfig.build.json
```

`dist/` is gitignored, so any change to core source needs a rebuild before downstream packages
see it.

## Subpath exports

Read the authoritative list from `package.json` `exports`:

| Import | What |
|---|---|
| `@semantra/core` | root barrel — brain, semantic graph types, graph/uuid helpers |
| `@semantra/core/api` | Zod request/response schemas + generated OpenAPI types (`OpenApiPaths`) |
| `@semantra/core/graph` | graph payload types + `normalize*` helpers |
| `@semantra/core/job` | job/runtime domain types |
| `@semantra/core/project` | project domain (`DEFAULT_PROJECT_ID`, project types) |
| `@semantra/core/types/supabase` | generated Supabase DB types |

## Module map

- **`src/brain/`** — the graph brain, feature-composed: `createSemanticBrain` (the live entry),
  `composeBrain`, and the feature barrel `src/brain/features/` (counts, search, pathfinding,
  ingest, export, subgraph, metrics, communities, …). This is the ONE brain. *(The legacy
  class-based `SemanticBrain` — ~918 LOC — was deleted 2026-07-18 under the WCA-154 ruling; do
  not reintroduce a class brain.)*
- **`src/api/`** — Zod schemas (`graphSchemas.ts`, `queryPlanSchemas.ts`, `index.ts`, …) and the
  generated OpenAPI types under `src/api/generated/`. Schemas are the contract; the typed web
  client (`openapi-fetch`) and server routes both bind to them. Regenerate with `pnpm gen:api`
  (offline: it boots the server app without listening), then run
  `npx eslint --fix packages/core/src/api/generated/openapi.types.ts`: the checked-in file is the
  generator's output with the `consistent-indexed-object-style` fix applied.
- **`src/graph/normalize.ts`** — node/link/payload normalization shared by server and client.
- **`src/lib/graphAttrHelpers.ts`** — typed boolean graph-attribute readers (e.g.
  `isEntityCollapsed`, `isEntityDimmed`) shared by core and the web painters.
- **`src/uuid.ts`** — `generateUUID`, the browser+Node-safe id generator. Web must use this
  instead of `crypto.randomUUID()` (WCA-152: `crypto.randomUUID` throws in insecure/older
  webview contexts).
- **`src/semanticBrain.types.ts`**, `src/ontology.ts`, `src/lib/localNameFromUri.ts` — shared
  domain types/helpers.
- **`project/`** (top-level, not under `src/`) — project domain, exposed at
  `@semantra/core/project`; included via `tsconfig.build.json`.
