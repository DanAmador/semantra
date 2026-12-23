import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";

import { isNoteGroupsQuery } from "@/entities/query/model/noteGroups";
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
    useShallow((s) => s.queries.filter((q) => isNoteGroupsQuery(q) || (isSinkProducer(q.producer) && !q.id.startsWith("sink:"))))
  );

  const semanticDescriptors = useMemo(() => {
    const groupsByQueryId = new Map(
      semanticQueries.flatMap((q) => (isNoteGroupsQuery(q) ? [[q.id, q.producer.groups] as const] : []))
    );
    return semanticQueries.flatMap((q) => {
      if (!isSinkProducer(q.producer)) return [];
      const producer = q.producer;
      const vaultAnchor = readDatasetAnchorSinkId(q.id);
      const anchorNodeId = vaultAnchor?.nodeId ?? readAnchorEntityId(q.id);
      return [
        {
          id: q.id,
          source: SEMANTIC_QUERY_SOURCE,
          params: {
            queryText: producer.text,
            threshold01: producer.threshold01,
            limit: producer.limit,
            // A group's sink whose query is gone knows no groups, so it pulls nothing.
            ...(vaultAnchor?.groupCount !== undefined
              ? { noteGroups: groupsByQueryId.get(q.parentId ?? "") ?? [] }
              : {}),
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
