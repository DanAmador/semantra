import { hostFor, propose } from "./parseRemoteQuery";
import type { QueryTextContext } from "./queryTextTypes";

import type { TripleSlot } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import type {
  QueryProposal,
  RemoteOperation,
  ResolvedEntity,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";

/**
 * Returns the resolved entity for a triple slot, a `{id:"", label}` placeholder when
 * the connector couldn't resolve the term (blocking Run via `unresolved`), or `null`
 * for a present non-entity slot (e.g. a numeric literal, v1-deferred).
 */
const entityOrPlaceholder = (
  slot: TripleSlot | undefined,
  role: UnresolvedTerm["role"],
  unresolved: readonly UnresolvedTerm[]
): ResolvedEntity | null => {
  if (slot?.kind === "entity" || slot?.kind === "type") return slot.entity;
  if (slot === undefined) {
    return { id: "", label: unresolved.find((term) => term.role === role)?.text ?? "" };
  }
  return null;
};

/**
 * Lowers a verb-less triple phrase (e.g. `human place of birth Berlin`) straight to a
 * {@link QueryProposal}, bypassing every verb keyword. Tried last in `parseRemoteQuery`'s
 * cascade; returns `null` when no property pivot is found so the caller falls through.
 */
export const parseTriple = async (
  text: string,
  context: QueryTextContext,
  options?: { signal?: AbortSignal }
): Promise<QueryProposal | null> => {
  const host = hostFor(context, "expand");
  if (!host?.connector.resolveTripleTerms) return null;

  const r = await host.connector.resolveTripleTerms({
    text: text.trim(),
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (!r.property || !r.openSlot) return null; // not a (well-formed) triple → fall through

  let operation: RemoteOperation;
  let explanation: string;

  if (r.openSlot === "subject" && r.subject?.kind === "type") {
    const value = entityOrPlaceholder(r.object, "entity", r.unresolved);
    if (!value) return null; // non-entity object (e.g. numeric literal) — v1-deferred
    operation = {
      kind: "match",
      type: r.subject.entity,
      predicates: [{ kind: "entity", property: r.property, value }],
      limit: LOOKUP_LIMIT_DEFAULT,
    };
    explanation = `Find ${r.subject.entity.label} matching ${r.property.label}:${value.label}, in ${host.sourceName}.`;
  } else if (r.openSlot === "subject") {
    const anchor = entityOrPlaceholder(r.object, "entity", r.unresolved);
    if (!anchor) return null; // non-entity object (e.g. numeric literal) — v1-deferred
    operation = { kind: "expand", anchor, property: r.property, direction: "in", limit: LOOKUP_LIMIT_DEFAULT };
    explanation = `Find entities whose ${r.property.label} is ${anchor.label}, in ${host.sourceName}.`;
  } else if (r.openSlot === "object" && r.subject?.kind === "entity") {
    operation = {
      kind: "expand",
      anchor: r.subject.entity,
      property: r.property,
      direction: "out",
      limit: LOOKUP_LIMIT_DEFAULT,
    };
    explanation = `Find ${r.subject.entity.label}'s ${r.property.label}, in ${host.sourceName}.`;
  } else {
    return null;
  }

  return propose(host, operation, explanation, r.unresolved);
};
