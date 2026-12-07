import { serializeProducer, type GroupNameFor, type HandleForResultId } from "./serializeProducer";

import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";

/** `@handle` for a `byQueryResult` reference, from the lines around it. */
export const handleLookup = (queries: readonly NamedQuery[]): HandleForResultId => {
  const handles = new Map(queries.map((query) => [resultIdForNamedQuery(query), query.handle]));
  return (resultId) => handles.get(resultId);
};

const PIPELINE_VERB = "highlight";

/**
 * The line's query in the command grammar, the text that would make it again. A pipeline prints
 * with its own action (`hide …`), since the shared printer writes the neutral `highlight`; one
 * with no action prints as its condition alone.
 */
export const consoleLineText = (
  query: NamedQuery,
  handleForResultId: HandleForResultId = () => undefined,
  groupNameFor?: GroupNameFor
): string => {
  const text = serializeProducer(query.producer, handleForResultId, groupNameFor);
  if (query.producer.kind !== "pipeline") return text;
  if (text.startsWith(`${PIPELINE_VERB} `)) {
    // A line with no action (a Group from a condition) only holds its result: just the condition.
    if (!query.action) return text.slice(PIPELINE_VERB.length + 1);
    return query.action === PIPELINE_VERB ? text : `${query.action} ${text.slice(PIPELINE_VERB.length + 1)}`;
  }
  // A path leads with its own verb, so another action goes in front of it (`hide path A to B`).
  if (query.producer.source.kind === "path" && query.action && query.action !== PIPELINE_VERB) {
    return `${query.action} ${text}`;
  }
  return text;
};
