import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isOwnQuery } from "@/features/workspace-pages/overview/overviewModel";

/**
 * What a Dataset's page reads of the Queries (#205). Pure. A live Dataset holds only what its
 * Queries fetched, and its page says how many brought it in.
 */

/** Whether a Query fetches from the Dataset, itself or through one of the Queries it holds. */
const fetchesFrom = (query: NamedQuery, sourceId: string): boolean => {
  const { producer } = query;
  if (producer.kind === "remote") return producer.plan.sourceId === sourceId;
  if (producer.kind === "compound") return producer.children.some((child) => fetchesFrom(child, sourceId));
  return false;
};

/**
 * The Queries a person made that bring the Dataset's nodes into the Scene: each of their own rows
 * that fetches from it, directly or through a Query it holds. The rows the Queries panel lists.
 */
export const queriesFetching = (queries: readonly NamedQuery[], sourceId: string): NamedQuery[] =>
  queries.filter((query) => isOwnQuery(query) && fetchesFrom(query, sourceId));
