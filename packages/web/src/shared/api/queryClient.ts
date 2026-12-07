import { QueryClient } from "@tanstack/react-query";

import { PERSIST_MAX_AGE_MS } from "./queryPersister";

/**
 * Shared TanStack Query client, exported so non-React code (e.g. Wikidata
 * search/identity lookups) can route through `queryClient.fetchQuery` for
 * dedup/caching instead of calling `fetch` directly.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Must be >= the persister's maxAge, or a persisted query could be
      // GC'd from memory before PersistQueryClientProvider can dehydrate it.
      gcTime: PERSIST_MAX_AGE_MS,
    },
  },
});
