import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { type CommandCandidate } from "@/entities/query/command/text";
import { printEntityRef, splitEntityRef } from "@/entities/query/command/text/entityRef";
import { lookupExplanation } from "@/entities/query/command/text/lookupExplanation";
import { isCommandShaped } from "@/entities/query/command/text/structuralVerbs";
import { isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { RemoteQueryPlan, ResolvedEntity } from "@/entities/query/model/remoteQuery";

/**
 * #60 one-Enter find (audit F01). A plain entity search used to take two Enters and land one
 * unconnected node: the first Enter pinned `Label (Id)` into the phrase, the second ran a
 * depth-0 lookup. Now Enter on an entity row runs the lookup straight away, one hop out, so
 * the entity arrives with its neighbors. Multi-term input (path, `find X where`, a connection
 * phrase, any other command) keeps pinning, because there the row picks ONE term of a larger
 * phrase that the proposal card then stages.
 *
 * The decision travels ON THE ROW. The palette decides once per render which state the
 * connector's entity rows are in ({@link prepareEntityRows}), and brands them:
 *   - `run`: a plain search whose results answer the current text. Enter or click runs the
 *     row's neighbourhood lookup ({@link isOneEnterRow}); a row from outside the person's own
 *     Datasets has to be picked first (it is `fuzzy`).
 *   - `pending`: a plain search whose rows still answer an OLDER text (the newer search is
 *     out). Enter and click do nothing, so a fast Enter can never run the previous term's hit
 *     ({@link isPendingEntityRow}).
 *   - `pin`: grammar or connection input. The row pins its entity into the phrase.
 * Pinning (Tab anywhere, Enter in `pin` state) inserts the row's own lookup entity as a
 * `Label (Id)` ref ({@link entityPinOf}), offered only where that ref will re-resolve.
 * Enter, click, Tab and the footer all ask the row they are handed, so what the footer
 * promises and what the keys do stay one value (PG6).
 */

/** How far out a one-Enter lookup reaches: the entity and its direct neighbors. */
export const ONE_ENTER_LOOKUP_DEPTH = 1 as const;

export type EntityRowMode = "run" | "pending" | "pin";

/** What pinning a row inserts: its lookup entity, and that entity printed as a `Label (Id)` ref. */
export interface EntityPin {
  id: string;
  label: string;
  text: string;
  /** The connector's own description of the entity, when it resolved one (#76 kind hint). */
  description?: string;
}

/**
 * The same lookup, one hop out. Anything that is not a depth-0 remote lookup is returned
 * as-is (same reference). The proposal is rebuilt through `proposalForPlan`, so the canonical
 * text comes from the printer: the one-Enter query and a typed `find Label (Id) depth 1` print
 * identically, and therefore mint the same query id (`remoteQueryIdFor`) instead of two.
 */
export const neighbourhoodLookupCommand = (command: QueryCommand): QueryCommand => {
  if (command.family !== "remote") return command;
  const { plan } = command.proposal;
  const { operation } = plan;
  if (operation.kind !== "lookup" || operation.depth !== 0) return command;
  return {
    family: "remote",
    proposal: proposalForPlan(
      { ...plan, operation: { ...operation, depth: ONE_ENTER_LOOKUP_DEPTH } },
      lookupExplanation(operation.entity.label, ONE_ENTER_LOOKUP_DEPTH, plan.sourceName),
      command.proposal.unresolved
    ),
  };
};

/** The row's depth-0 remote lookup: its plan and entity. Connector entity rows carry exactly this. */
const depth0LookupOf = (
  row: CommandCandidate
): { plan: RemoteQueryPlan; entity: ResolvedEntity } | undefined => {
  for (const command of row.commands) {
    if (command.family !== "remote") continue;
    const { plan } = command.proposal;
    if (plan.operation.kind === "lookup" && plan.operation.depth === 0) {
      return { plan, entity: plan.operation.entity };
    }
  }
  return undefined;
};

/**
 * The pin for a row, or undefined where pinning would corrupt the input. The pinned phrase is
 * re-parsed against the palette's lookup host, so a row searched from another source would
 * resolve its id against the wrong connector; and an id the `Label (Id)` notation cannot carry
 * (spaces, parentheses) would not read back as that id.
 */
const computePin = (row: CommandCandidate, lookupHostSourceId: string | undefined): EntityPin | undefined => {
  const lookup = depth0LookupOf(row);
  if (!lookup || !lookupHostSourceId || lookup.plan.sourceId !== lookupHostSourceId) return undefined;
  const { id, label, description } = lookup.entity;
  const text = printEntityRef({ id, label });
  if (splitEntityRef(text)?.id !== id) return undefined;
  return description ? { id, label, text, description } : { id, label, text };
};

/** Brands, keyed by the exact row object the palette hands to cmdk. A brand, not a field: `CommandCandidate` is a model type shared with every other surface. */
const runRows = new WeakSet<CommandCandidate>();
const pendingRows = new WeakSet<CommandCandidate>();
const pinFor = new WeakMap<CommandCandidate, EntityPin>();
/** Per input row, so re-assembling the list hands cmdk the same row object while the search result is unchanged. */
const runCopyFor = new WeakMap<CommandCandidate, CommandCandidate>();
const pendingCopyFor = new WeakMap<CommandCandidate, CommandCandidate>();

/** True when Enter on this row runs its entity's neighbourhood. */
export const isOneEnterRow = (candidate: CommandCandidate | undefined): boolean =>
  candidate !== undefined && runRows.has(candidate);

/** True when this row answers an older search than the current text: Enter, click and Tab do nothing. */
export const isPendingEntityRow = (candidate: CommandCandidate | undefined): boolean =>
  candidate !== undefined && pendingRows.has(candidate);

/** A source's search hit, in any of the states the palette brands it with. */
export const isBrandedEntityRow = (row: CommandCandidate): boolean => runRows.has(row) || pendingRows.has(row) || pinFor.has(row);

/** The one entity a row brings into the Scene, and the source it is from; undefined for any other row. */
export const lookedUpBy = (row: CommandCandidate): { sourceId: string; id: string; label: string; depth: number } | undefined => {
  for (const command of row.commands) {
    if (command.family !== "remote") continue;
    const { sourceId, operation } = command.proposal.plan;
    return operation.kind === "lookup" ? { sourceId, id: operation.entity.id, label: operation.entity.label, depth: operation.depth } : undefined;
  }
  return undefined;
};

/** What pinning this row inserts, or undefined when it cannot be pinned here. */
export const entityPinOf = (candidate: CommandCandidate | undefined): EntityPin | undefined =>
  candidate === undefined ? undefined : pinFor.get(candidate);

const runCopy = (row: CommandCandidate): CommandCandidate | undefined => {
  const cached = runCopyFor.get(row);
  if (cached) return cached;
  let widened = false;
  const commands = row.commands.map((command) => {
    const next = neighbourhoodLookupCommand(command);
    if (next !== command) widened = true;
    return next;
  });
  if (!widened) return undefined;
  // From outside, it runs only when picked: a bare Enter on a word never brings strangers in.
  const outside = !isImportedDatasetId(depth0LookupOf(row)?.plan.sourceId);
  const copy: CommandCandidate = { ...row, commands, ...(outside ? { resolution: "fuzzy" as const } : {}) };
  runRows.add(copy);
  runCopyFor.set(row, copy);
  return copy;
};

const pendingCopy = (row: CommandCandidate): CommandCandidate | undefined => {
  if (!depth0LookupOf(row)) return undefined;
  const cached = pendingCopyFor.get(row);
  if (cached) return cached;
  const copy: CommandCandidate = { ...row };
  pendingRows.add(copy);
  pendingCopyFor.set(row, copy);
  return copy;
};

/**
 * The connector's entity rows as the palette should offer them in `mode` (see the module
 * docblock). Rows carrying no depth-0 lookup (nothing to widen, pin or hold) pass through
 * unchanged and unbranded, so this is safe over the whole result list. The pin is recomputed
 * on every call because it depends on the current lookup host.
 */
export const prepareEntityRows = (
  rows: readonly CommandCandidate[],
  { mode, lookupHostSourceId }: { mode: EntityRowMode; lookupHostSourceId: string | undefined }
): CommandCandidate[] =>
  rows.map((row) => {
    if (mode === "pending") return pendingCopy(row) ?? row;
    const out = mode === "run" ? (runCopy(row) ?? row) : row;
    if (out !== row || mode === "pin") {
      const pin = computePin(row, lookupHostSourceId);
      if (pin) pinFor.set(out, pin);
      else pinFor.delete(out);
    }
    return out;
  });

/**
 * Whether the palette is in the plain entity-search state, where an entity row runs on Enter
 * (true) rather than pinning (false). True only for input that is not grammar at all: no
 * remote verb (`isVerbLessQuery`), no other command the grammar knows (`isCommandShaped`:
 * detach, hide, label, `@handle`, `kind:` …, derived from the grammar's own verb lists), no
 * property phrase, and no committed pill already followed by more input. The narrower
 * `hasCommittedPillBeforeCaret` (not the caret-agnostic `hasCommittedPill`) is deliberate: a
 * bare word that self-pills as a known kind (`volcano`) is still a plain search.
 */
export const entityEnterRuns = ({
  query,
  isVerbLessQuery,
  hasPropertyPhraseText,
  hasCommittedPillBeforeCaret,
}: {
  query: string;
  isVerbLessQuery: boolean;
  hasPropertyPhraseText: boolean;
  hasCommittedPillBeforeCaret: boolean;
}): boolean =>
  isVerbLessQuery &&
  !hasPropertyPhraseText &&
  !hasCommittedPillBeforeCaret &&
  !isCommandShaped(query);

/**
 * The footer line for a one-Enter row, short enough not to clip in the footer's hint slot:
 * "Bring Ada Lovelace and its neighbors". The full sentence, with the source, stays on the
 * row's command as the query's name. Undefined when the row runs no remote lookup.
 */
export const oneEnterFooterText = (candidate: CommandCandidate): string | undefined => {
  for (const command of candidate.commands) {
    if (command.family === "remote" && command.proposal.plan.operation.kind === "lookup") {
      return `Bring ${command.proposal.plan.operation.entity.label} and its neighbors`;
    }
  }
  return undefined;
};

/** The footer line for a row whose search is still catching up with the text. */
export const PENDING_ENTITY_FOOTER = "Still searching for what you typed";
