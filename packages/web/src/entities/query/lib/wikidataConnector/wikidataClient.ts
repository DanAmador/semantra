import {
  resolveEntityLabel,
  type WikidataLabels,
} from "./identity";
import { WIKIMEDIA_API_USER_AGENT } from "./sparql";

import { sendRequest } from "@/shared/api/network";
import { queryClient } from "@/shared/api/queryClient";

export interface WikipediaSummary {
  extract?: string;
  desktopUrl?: string;
}

interface GetWikipediaSummaryOptions {
  signal?: AbortSignal;
}

interface WikipediaSummaryResponse {
  extract?: string;
  content_urls?: {
    desktop?: {
      page?: string;
    };
  };
}

const getWikipediaSummary = async (
  title: string,
  { signal }: GetWikipediaSummaryOptions = {},
): Promise<WikipediaSummary> =>
  // Route through the shared TanStack cache so repeated hovers over the same
  // title de-dupe and reuse the summary. Summaries are stable → staleTime Infinity.
  queryClient.fetchQuery({
    queryKey: ["wikipedia-summary", title],
    staleTime: Infinity,
    queryFn: async () => {
      const response = await sendRequest(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
        {
          signal,
          headers: {
            "Api-User-Agent": WIKIMEDIA_API_USER_AGENT,
          },
        },
      );
      if (!response.ok) {
        throw new Error(`Wikipedia summary failed (${response.status})`);
      }

      const data = (await response.json()) as WikipediaSummaryResponse;
      return {
        extract: data.extract,
        desktopUrl: data.content_urls?.desktop?.page,
      };
    },
  });

export interface WikidataEntityMeta {
  label?: string;
  description?: string;
}

interface GetEntityMetaOptions {
  signal?: AbortSignal;
}

interface WbGetEntitiesResponse {
  entities?: Record<
    string,
    | {
        missing?: string;
        labels?: WikidataLabels;
        descriptions?: WikidataLabels;
        aliases?: Record<string, Array<{ value?: string }> | undefined>;
        sitelinks?: Record<string, { site?: string; title?: string } | undefined>;
      }
    | undefined
  >;
}

interface GetEnwikiTitleOptions {
  signal?: AbortSignal;
}

/**
 * Lazily resolve an entity's English Wikipedia article title from its enwiki
 * sitelink, since path/expand-materialized nodes never carry it directly.
 * Returns `undefined` if there's no linked article; throws on a non-ok response.
 */
const getEnwikiTitle = async (
  qid: string,
  { signal }: GetEnwikiTitleOptions = {},
): Promise<string | undefined> => {
  const response = await sendRequest(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
      qid,
    )}&props=sitelinks&sitefilter=enwiki&format=json&origin=*`,
    {
      signal,
      headers: {
        "Api-User-Agent": WIKIMEDIA_API_USER_AGENT,
      },
    },
  );
  if (!response.ok) {
    throw new Error(`Wikidata sitelink lookup failed (${response.status})`);
  }

  const data = (await response.json()) as WbGetEntitiesResponse;
  return data.entities?.[qid]?.sitelinks?.enwiki?.title;
};

/**
 * Lazily fetch one entity's label + description for hover-time metadata, resolving
 * the label through {@link resolveEntityLabel} (en → mul → alias). Returns
 * `undefined` if the entity is missing; throws on a non-ok response.
 */
const getEntityMeta = async (
  qid: string,
  { signal }: GetEntityMetaOptions = {},
): Promise<WikidataEntityMeta | undefined> => {
  const response = await sendRequest(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
      qid,
    )}&props=labels%7Cdescriptions%7Caliases&languages=en%7Cmul&format=json&origin=*`,
    {
      signal,
      headers: {
        "Api-User-Agent": WIKIMEDIA_API_USER_AGENT,
      },
    },
  );
  if (!response.ok) {
    throw new Error(`Wikidata entity meta failed (${response.status})`);
  }

  const data = (await response.json()) as WbGetEntitiesResponse;
  const entity = data.entities?.[qid];
  if (!entity || "missing" in entity) {
    return undefined;
  }

  const aliases = [
    ...(entity.aliases?.en ?? []),
    ...(entity.aliases?.mul ?? []),
  ]
    .map((alias) => alias?.value)
    .filter((value): value is string => Boolean(value));

  const label = resolveEntityLabel(entity.labels, undefined, aliases);
  const description =
    entity.descriptions?.en?.value ?? entity.descriptions?.mul?.value;
  return { label, description };
};

export const wikidataClient = {
  getWikipediaSummary,
  getEntityMeta,
  getEnwikiTitle,
};
