import { hashPathIntent } from "./pathIntent";

import type { CommandChip } from "@/entities/query/command/text/queryTextTypes";
import type {
  RemoteOperation,
  ResolvedEntity,
} from "@/entities/query/model/remoteQuery";

/**
 * The shared core of a Wikidata `path` palette candidate. Two channels mint the
 * same path proposal — the synchronous QID-only `suggestCommands`
 * (`wikidataConnector.ts`) and the async name-resolving `searchWikidataEntities`
 * (`search.ts`) — and had been building the `path` operation, its explanation,
 * chips, variant id, and label from identical templates that could drift (they
 * were, verbatim, at two call sites). This centralizes those five pieces; each
 * channel keeps its own entry logic (QID-only vs `wbsearchentities` resolution)
 * and its own candidate shaping (`structuralCandidate` vs the hand-rolled
 * bare-id shape), feeding this its resolved `{id,label}` endpoints and source
 * name.
 *
 * `intent` present ⇒ beam search: the `semantic` key is omitted (never set to
 * `undefined`) when absent, so a strict path never carries an empty intent, and
 * the beam label/variant follow from the same flag the operation does.
 */
export interface WikidataPathCore {
  variantId: string;
  label: string;
  operation: RemoteOperation;
  explanation: string;
  chips: CommandChip[];
}

export const wikidataPathCore = (
  {
    left,
    right,
    intent,
  }: { left: ResolvedEntity; right: ResolvedEntity; intent?: string | undefined },
  sourceName: string
): WikidataPathCore => ({
  variantId: intent
    ? `wikidata-path:${left.id}-${right.id}:beam:${hashPathIntent(intent)}`
    : `wikidata-path:${left.id}-${right.id}`,
  label: intent
    ? `Find semantic path: ${left.label} to ${right.label}`
    : `Find path: ${left.label} to ${right.label}`,
  operation: {
    kind: "path",
    sources: [{ id: left.id, label: left.label }],
    targets: [{ id: right.id, label: right.label }],
    ...(intent ? { semantic: { intent } } : {}),
  },
  explanation: `Trace a bounded connection from ${left.label} to ${right.label} in ${sourceName}.`,
  chips: [
    { kind: "action", label: "path" },
    { kind: "source", label: `${left.label} ➔ ${right.label}` },
    ...(intent ? [{ kind: "query" as const, label: `"${intent}"` }] : []),
  ],
});
