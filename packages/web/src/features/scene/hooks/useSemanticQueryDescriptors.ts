import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { isSinkProducer } from "@/entities/query/model/queryProducerGuards";
import {
  SEMANTIC_QUERY_SOURCE,
  readAnchorEntityId,
  readDatasetAnchorSinkId,
} from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/** Maps current semantic queries in the named query store to descriptors for the query runtime. */
export function useSemanticQueryDescriptors() {
  const semanticQueries = useNamedQueryStore(
    useShallow((s) => s.queries.filter((q) => isSinkProducer(q.producer) && !q.id.startsWith("sink:")))
  );

  const semanticDescriptors = useMemo(() => {
    return semanticQueries.flatMap((q) => {
      if (!isSinkProducer(q.producer)) return [];
      const producer = q.producer;
      const anchorNodeId = readDatasetAnchorSinkId(q.id)?.nodeId ?? readAnchorEntityId(q.id);
      return [
        {
          id: q.id,
          source: SEMANTIC_QUERY_SOURCE,
          params: {
            queryText: producer.text,
            threshold01: producer.threshold01,
            limit: producer.limit,
            ...(anchorNodeId
              ? { anchorNodeId, mode: "sink" as const, sinkId: q.id }
              : {}),
          },
        },
      ];
    });
  }, [semanticQueries]);

  return semanticDescriptors;
}
