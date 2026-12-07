/**
 * TanStack `queryOptions()` factories for Wikidata client calls. Colocated with
 * `wikidataClient` (the connector owns its own HTTP client) so a `useQuery` site
 * and an imperative `fetchQuery` call can't drift. Cache keys stay centralized in
 * `shared/api/queryKeys`.
 */

import { queryOptions } from "@tanstack/react-query";

import { wikidataClient, type WikipediaSummary } from "./wikidataClient";

import { wikidataSitelinkQueryKey, wikidataSummaryQueryKey } from "@/shared/api/queryKeys";


export const wikidataSummaryOptions = (title: string | undefined, enabled: boolean) =>
  queryOptions<WikipediaSummary, Error>({
    queryKey: wikidataSummaryQueryKey(title ?? ""),
    queryFn: ({ signal }) => wikidataClient.getWikipediaSummary(title!, { signal }),
    enabled: Boolean(title) && enabled,
    staleTime: Infinity,
    retry: 1,
  });

export const wikidataSitelinkOptions = (qid: string | undefined, enabled: boolean) =>
  queryOptions<string | undefined, Error>({
    queryKey: wikidataSitelinkQueryKey(qid ?? ""),
    queryFn: ({ signal }) => wikidataClient.getEnwikiTitle(qid!, { signal }),
    enabled: Boolean(qid) && enabled,
    staleTime: Infinity,
    retry: 1,
  });
