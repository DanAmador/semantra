# Mock API layer (static-demo fixtures)

Demo-only fixtures served by [MSW](https://mswjs.io/), **in-process** — `getResponse(handlers,
request)`, no service worker (F21: a service worker is unavailable on an insecure origin, e.g. a
LAN http address, which broke the demo there; `getResponse` works on any origin). MSW answers
**only** `*/api/v1/*` — every Wikidata / Wikipedia / vector request stays live-network in **both**
the real and static builds.

`shared/api/serverFetch.ts` is the mode switch: the real build's `serverFetch` is exactly `fetch`;
in static mode it dynamically imports `staticFetch.ts` (this MSW-backed responder) instead, so the
mock module never ships in the real build's entry chunk. It is wired into every request bound for
the app server — the typed `client` (`shared/api/apiClient.ts`, via openapi-fetch's `fetch` option)
and `authedFetch`/`authedFetchRaw` (`shared/api/authedFetch.ts`) — so nothing needs to know which
mode it's running in. `main.tsx`'s `startMocks()` just warms the dynamic import ahead of the app
mounting (mounts only when `VITE_STATIC && (PROD || VITE_MOCK)`); it starts nothing.

Unhandled `/api/v1/*` calls answer a 503 JSON error and log a `console.debug` (T8/AEA-008) so a
missing handler is visible in demo QA instead of failing silently, without being noisy. Handler
bodies are bound to the real core schemas with `satisfies` (T7/AEA-006) — drift is a `tsc` error,
not a runtime surprise.

## Add-an-endpoint checklist (AEA-010)

Adding a server endpoint the static demo must render touches **five** places — step 5 is invisible
and, if skipped, breaks the deployed demo silently:

1. **Zod schema** in `packages/core/src/api/`.
2. **Regenerate OpenAPI types** — `packages/server/scripts/generateCoreOpenApiTypes.ts`
   (root `pnpm gen:api`).
3. **Server route** under `packages/server/routes/**`.
4. **Web hook** via the typed `client` (`shared/api/apiClient.ts`).
5. **MSW handler** in `handlers/index.ts`, bound to the same schema with `satisfies` — skip this
   and the static demo breaks silently.
