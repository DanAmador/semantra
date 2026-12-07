import { useQuery } from "@tanstack/react-query";

import {
  wikidataSitelinkOptions,
  wikidataSummaryOptions,
} from "@/entities/query/lib/wikidataConnector/wikidataQueryOptions";

/**
 * When only a `qid` is known, resolves the enwiki title first, then fetches the
 * summary. A sitelink that errors or resolves to no article degrades to `noArticle`.
 */
export const useWikidataSummary = (
  title: string | undefined,
  qid: string | undefined,
  enabled = true,
) => {
  const needsTitle = !title && Boolean(qid);
  const sitelink = useQuery(wikidataSitelinkOptions(qid, needsTitle && enabled));
  const resolvedTitle = title ?? sitelink.data;
  const summary = useQuery(
    wikidataSummaryOptions(resolvedTitle, Boolean(resolvedTitle) && enabled),
  );

  return {
    ...summary,
    resolvedTitle,
    isResolvingTitle: needsTitle && enabled && sitelink.isPending,
    noArticle:
      (!title && !qid) ||
      (needsTitle && (sitelink.isError || (sitelink.isSuccess && !sitelink.data))),
  };
};
