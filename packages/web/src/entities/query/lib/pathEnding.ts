/**
 * The three ways a path search ends, worded once for every source (ticket
 * semantra/load-by-query/266): a route was `found`, there is `none` (the search covered what it was
 * allowed to and found no route), or it `limit`ed out (a bound was hit first, so a route may still
 * exist). Wikidata and files both read their wording from here, so the same ending reads the same.
 */
export type PathEnding = "found" | "none" | "limit";

export const pathEndingText = (ending: PathEnding, endpoints: string, links?: number): string => {
  switch (ending) {
    case "found":
      return links === undefined
        ? `Path found between ${endpoints}.`
        : `Path found between ${endpoints}: ${links} ${links === 1 ? "link" : "links"}.`;
    case "none":
      return `No path found between ${endpoints}.`;
    case "limit":
      return `No short path found between ${endpoints} within the search limit. A longer path may exist: try narrowing the ends or allowing more link types.`;
  }
};

/** How a fetched route's payload ends: no nodes at all is "none"; a route needs two. */
export const endingOfRoute = (nodeCount: number): PathEnding => (nodeCount >= 2 ? "found" : "none");
