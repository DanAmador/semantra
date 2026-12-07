import { type CommandCandidate } from "@/entities/query/command/text";
import { isBareEntityRef, splitEntityRef } from "@/entities/query/command/text/entityRef";
import {
  hostFor,
  lookupExplanation,
  propose,
} from "@/entities/query/command/text/parseRemoteQuery";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import {
  entityLabelsFromPlan,
  LOOKUP_LIMIT_DEFAULT,
  type QueryProposal,
  type ResolvedEntity,
} from "@/entities/query/model/remoteQuery";

/** Pulls the two endpoint terms out of a free-typed path; null unless both sides are present, the signal to offer piecewise disambiguation instead of a silent top-1 resolve. */
export const parsePathTerms = (query: string): [string, string] | null => {
  const match = query.match(/^(?:path:?\s+)?(.+?)\s+(?:to|-->)\s+(.+?)\s*$/i);
  if (!match) return null;
  const left = match[1]!.trim();
  const right = match[2]!.trim();
  return left && right ? [left, right] : null;
};

/** Routing candidate that opens PathComposer seeded with the typed endpoints. */
export const pathDisambiguateCandidate = ([left, right]: [string, string]): CommandCandidate => ({
  id: "template-path-disambiguate",
  label: `path ${left} to ${right}`,
  hint: `Disambiguate each endpoint: ${left} → ${right}`,
  group: "Structural",
  confidence: 1.0,
  program: { sourceText: `path ${left} to ${right}`, statements: [] },
  commands: [],
  diagnostics: [],
  chips: [{ kind: "action", label: "path" }],
  disabled: false,
});

/** The id of the row a compiling `find`/`path` phrase mints; the resolved proposal is a REAL candidate, not a card floating above the list, so cmdk owns its selection/navigation/Enter. */
export const REMOTE_PROPOSAL_ID = "remote-proposal";

/** Every id the resolved plan bound, mapped to the name it bound to; turns a `Q20811` in the input into an `Ada` pill by reading back what the proposal already resolved, rather than a second lookup that could disagree. */
export const proposalEntityLabels = (proposal: QueryProposal): Map<string, string> =>
  entityLabelsFromPlan(proposal.plan);

/**
 * Every id a resolved plan bound that came with a description, mapped to it (#76). The
 * predicate slot reads a pinned subject's kind off its description when the scene doesn't
 * know the entity yet ("English mathematician (1815–1852)" reads as a person).
 */
export const proposalEntityDescriptions = (proposal: QueryProposal): Map<string, string> => {
  const described = new Map<string, string>();
  const add = (entity: ResolvedEntity) => {
    if (entity.id && entity.description) described.set(entity.id, entity.description);
  };
  const { operation } = proposal.plan;
  switch (operation.kind) {
    case "lookup":
      add(operation.entity);
      break;
    case "path":
      operation.sources.forEach(add);
      operation.targets.forEach(add);
      break;
    case "match":
      add(operation.type);
      for (const predicate of operation.predicates) {
        if (predicate.kind === "entity") add(predicate.value);
      }
      break;
    case "expand":
      add(operation.anchor);
      break;
    case "semantic":
    case "load":
      break;
  }
  return described;
};

/** The resolved plan, as the list's first row; `disabled` when a term is unresolved so it cannot be Entered, and selection falls through to the disambiguation rows below. */
export const remoteProposalCandidate = (proposal: QueryProposal): CommandCandidate => ({
  id: REMOTE_PROPOSAL_ID,
  label: proposal.explanation,
  hint: proposal.canonicalText,
  group: "Structural",
  confidence: 1.0,
  program: { sourceText: proposal.canonicalText, statements: [] },
  commands: [{ family: "remote", proposal }],
  diagnostics: [],
  chips: [{ kind: "action", label: proposal.plan.operation.kind }],
  disabled: proposal.unresolved.length > 0,
});

/**
 * The same row, built SYNCHRONOUSLY from an already-resolved `Label (Id)` ref instead of
 * waiting for `useRemoteQueryProposal` to confirm the id again (200ms debounce plus a
 * connector round trip). Returns undefined when the text is not a bare entity ref, when its
 * id is not one this session has actually resolved, or when no attached source can serve a
 * lookup.
 *
 * What makes this sound rather than optimistic guessing is `entityLabels`, NOT the text.
 * `isBareEntityRef` recognises shape only — its `splitEntityRef` accepts any `Word (token)`,
 * so a hand-typed or pasted `Mercury (planet)` reads as a ref whose "id" is `planet`.
 * Synthesising a row from shape alone would put a runnable, default-selected row in front of
 * the user promising a lookup that returns nothing. So the id must be present in
 * `entityLabels`, the map of ids this session has seen a connector resolve — written at
 * commit time by `disambiguateEntity` and by every settled proposal (CommandPalette.tsx).
 * That is a real connector confirmation, already in memory, which is exactly what the awaited
 * call in `parseRemoteQuery`'s lookup arm would go and fetch. The host is a synchronous
 * registry read, and the depth/direction/limit are constants, so nothing is left to learn.
 *
 * The LABEL comes from `entityLabels` too, not from the text. Reading it off the pill would
 * make the row restate whatever the user has typed: edit a character inside a real pill
 * (`huma (Q5)`) and a text-derived row says "Bring huma into the scene" until the real
 * proposal — which resolves Q5 and gets `human` — overwrites it. Taking the label from the
 * same map the id was confirmed in, and the sentence from the parser's own
 * `lookupExplanation`, means this row reads identically to the one that replaces it.
 *
 * Kept when the resolve ERRORS as well as while it is in flight: the failure is in confirming
 * an id we already have confirmed, so withdrawing the one runnable row would punish the user
 * for a network the banner above the list is already reporting. A `ready` proposal always
 * replaces it (same id), including a `ready`-but-unresolved one, which correctly disables the
 * row.
 */
export const bareRefProposalCandidate = (
  text: string,
  context: QueryTextContext,
  /** Ids this session has seen a connector resolve, mapped to the label it resolved to. */
  entityLabels: ReadonlyMap<string, string>,
  propertyPhrases?: readonly string[]
): CommandCandidate | undefined => {
  const trimmed = text.trim();
  if (!isBareEntityRef(trimmed, propertyPhrases)) return undefined;
  const ref = splitEntityRef(trimmed);
  if (!ref) return undefined;
  const label = entityLabels.get(ref.id);
  if (!label) return undefined;
  const host = hostFor(context, "lookup");
  if (!host) return undefined;
  const proposal = propose(
    host,
    {
      kind: "lookup",
      entity: { id: ref.id, label },
      depth: 0,
      direction: "both",
      limit: LOOKUP_LIMIT_DEFAULT,
    },
    lookupExplanation(label, 0, host.sourceName),
    []
  );
  return {
    ...remoteProposalCandidate(proposal),
    // `remoteProposalCandidate`'s chip is the plan's operation kind, which reads `lookup`.
    // This row renders as an ordinary suggestion until the proposal settles into the richer
    // card, so its chip is copy a first-timer reads on the one row this card is about.
    chips: [{ kind: "action", label: "add" }],
  };
};
