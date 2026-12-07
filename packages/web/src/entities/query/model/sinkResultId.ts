import { NAMED_RESULT_PREFIX } from "@/entities/query/model/namedQuery";

// Sink id helpers: a sink has a private descriptor id `semantic:sink:<sinkId>` (staging buffer)
// and a canonical result id `named:sink:<sinkId>` that every `@handle`/`byQueryResult` ref targets.
// Pure (no React/store) so both the store and derivation hooks can import without a cycle.

/** Query-id prefix for a sink's synthesized NamedQuery (`sink:<sinkId>`). */
export const SINK_QUERY_ID_PREFIX = "sink:";

// The canonical registry result id a sink resolves under.
export const semanticSinkQueryResultId = (sinkId: string): string =>
  `${NAMED_RESULT_PREFIX}${SINK_QUERY_ID_PREFIX}${sinkId}`;
