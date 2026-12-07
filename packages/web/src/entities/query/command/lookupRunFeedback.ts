import { findQueryWhere } from "@/entities/query/lib/queryTree";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { isSystemQuery } from "@/entities/query/model/queryOrigin";

/**
 * Plain-words run feedback for a lookup (#60): "Added Ada Lovelace and 23 neighbors" rather
 * than "Added 24 nodes". Pure, so the run-feedback chip stays the single feedback surface and
 * only borrows the sentence from here; nothing in this module reads a store.
 */

/** The entity a user lookup centred on, and how far out it reached. */
export interface LookupRunSubject {
  label: string;
  depth: 0 | 1 | 2;
}

/**
 * The lookup subject behind a producer-result record's `resultId`, or null when that result
 * is not a user-authored lookup (a path, a match, a system bootstrap load, an unknown id).
 * Walks compound children, like every other result-id lookup (`findQueryWhere`).
 */
export const lookupRunSubjectForResult = (
  resultId: string,
  queries: readonly NamedQuery[]
): LookupRunSubject | null => {
  const query = findQueryWhere(queries, (candidate) => resultIdForNamedQuery(candidate) === resultId);
  if (!query || isSystemQuery(query)) return null;
  const { producer } = query;
  if (producer.kind !== "remote" || producer.plan.operation.kind !== "lookup") return null;
  const { entity, depth } = producer.plan.operation;
  return entity.label ? { label: entity.label, depth } : null;
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * One line saying what a lookup run added. `added` is how many nodes the scene grew by;
 * `resultSize` is how many nodes the lookup returned (the entity plus what surrounds it).
 * When the scene grew by less than the result, part of it was already on screen, so the line
 * counts what is new instead of claiming the whole neighborhood. Null when nothing was added,
 * and null when the scene grew by MORE than the lookup returned: something else landed in the
 * same window (a restore, a second fetch), and naming only the lookup would misreport it; the
 * caller falls back to the plain count (#60 review I4).
 */
export const describeLookupRun = ({
  subject,
  added,
  resultSize,
}: {
  subject: LookupRunSubject;
  added: number;
  resultSize: number;
}): string | null => {
  if (added <= 0 || added > resultSize) return null;
  const { label, depth } = subject;
  if (added < resultSize) return `Added ${count(added, "node", "nodes")} around ${label}`;
  const around = Math.max(resultSize - 1, 0);
  if (depth === 0 || around === 0) return `Added ${label}`;
  return depth === 1
    ? `Added ${label} and ${count(around, "neighbor", "neighbors")}`
    : `Added ${label} and ${count(around, "node", "nodes")} nearby`;
};
