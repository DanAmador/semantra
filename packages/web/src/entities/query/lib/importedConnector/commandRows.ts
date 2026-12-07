import { labelsWithPrefix, resolveNodeRef, type ImportedDataset } from "./datasetGraph";
import { isAnyKind, resolveImportedMatchTerms } from "./matchTerms";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { splitEntityRef } from "@/entities/query/command/text/entityRef";
import { lookupExplanation } from "@/entities/query/command/text/parseRemoteQuery";
import type { CommandCandidate } from "@/entities/query/command/text/queryTextTypes";
import { structuralCandidate } from "@/entities/query/command/text/structuralCandidate";
import {
  pathProposal,
  planFor,
  proposalForPlan,
  type RemoteHost,
} from "@/entities/query/lib/remoteHost";
import {
  LOOKUP_LIMIT_DEFAULT,
  type NumericMatchOp,
  type QueryProposal,
  type RemoteOperation,
  type ResolvedEntity,
} from "@/entities/query/model/remoteQuery";

/**
 * Palette rows an imported file contributes through `suggestCommands`. Each row's plan
 * names the imported source itself, so `find` / `path` / `find ... where` reach the file
 * even while another source (Wikidata in the demo) is the active one.
 *
 * Runs on every keystroke, so it never scans nodes. Cost per attached file:
 * exact names and community names are O(1) map lookups; a name prefix is an O(log n)
 * binary search over the sorted label index; `find ... where` resolves each field and
 * value from the per-file field-value index (O(1) per filter) and each kind from the
 * file's kind counts (O(kinds)); `community <prefix>` walks the community list
 * (O(communities)). All indexes are built once, when the file is imported.
 *
 * These regexes are a stopgap second reading of the grammar (`find`, `path`, `find ...
 * where`); routing through `entities/query/command/**` is lane P's follow-up.
 */

const MATCH_RE = /^find\s+(.+?)\s+where\s+(.+?)(?:\s+limit\s+(\d+))?$/i;
const PATH_RE = /^path\s+(.+?)\s+to\s+(.+)$/i;
const LOOKUP_RE = /^find\s+(.+?)(?:\s+depth\s+([012]))?$/i;
const COMMUNITY_RE = /^community\s+(.+)$/i;
const NUMERIC_FILTER_RE = /^(.+?)(>=|<=|=|>|<)\s*(\d+)$/;
const MATCH_LIMIT_MAX = 200;
const COMMUNITY_PREFIX_ROWS = 5;
const NAME_PREFIX_ROWS = 5;
const NAME_PREFIX_MIN_CHARS = 3;
/** Text that is a command, not a bare name. */
const VERB_RE = /^(find|path|community|load|attach|detach|seed|semantic)\b/i;

const commandFor = (proposal: QueryProposal): QueryCommand => ({ family: "remote", proposal });

const row = (input: {
  text: string;
  host: RemoteHost;
  proposal: QueryProposal;
  label: string;
  variant: string;
  action: string;
}): CommandCandidate =>
  structuralCandidate({
    sourceText: input.text,
    variantId: `imported:${input.host.sourceId}:${input.variant}`,
    label: input.label,
    hint: input.proposal.explanation,
    commands: [commandFor(input.proposal)],
    chips: [
      { kind: "action", label: input.action },
      { kind: "source", label: input.host.sourceName },
    ],
    confidence: 0.95,
  });

/** A node named exactly `text` (or pinned by a printed `Label (Id)` ref), if any. */
const resolveExact = (dataset: ImportedDataset, text: string): ResolvedEntity | undefined => {
  const ref = splitEntityRef(text);
  const byRef = ref ? resolveNodeRef(dataset, ref.id) : null;
  const nodeId = byRef ?? dataset.index.byLabel.get(text.trim().toLowerCase())?.[0];
  const node = nodeId ? dataset.index.nodes.get(nodeId) : undefined;
  return node ? { id: String(node.id), label: node.label ?? String(node.id) } : undefined;
};

const communityRow = (
  text: string,
  host: RemoteHost,
  community: { name: string; count: number },
): CommandCandidate => {
  const operation: RemoteOperation = {
    kind: "match",
    type: { id: "", label: "nodes" },
    predicates: [
      {
        kind: "entity",
        property: { id: "community_name", label: "community" },
        value: { id: "", label: community.name },
      },
    ],
    limit: Math.max(1, community.count),
  };
  return row({
    text,
    host,
    proposal: proposalForPlan(planFor(host, operation), `Community ${community.name} in ${host.sourceName}`),
    label: `Community ${community.name} (${community.count} nodes)`,
    variant: `community:${community.name.toLowerCase()}`,
    action: "community",
  });
};

const communityRows = (text: string, host: RemoteHost, dataset: ImportedDataset): CommandCandidate[] => {
  const exact = dataset.index.communities.get(text.toLowerCase());
  if (exact) return [communityRow(text, host, exact)];
  const named = COMMUNITY_RE.exec(text);
  if (!named) return [];
  const prefix = named[1]!.trim().toLowerCase();
  return Array.from(dataset.index.communities.entries())
    .filter(([key]) => key.startsWith(prefix))
    .slice(0, COMMUNITY_PREFIX_ROWS)
    .map(([, community]) => communityRow(text, host, community));
};

const parseFilters = (clause: string) =>
  clause
    .split(/\s+and\s+/i)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const numeric = NUMERIC_FILTER_RE.exec(part);
      if (numeric) return { field: numeric[1]!.trim(), value: numeric[3]!, op: numeric[2] as NumericMatchOp };
      const at = part.indexOf(":");
      return at === -1 ? { field: part, value: "" } : { field: part.slice(0, at).trim(), value: part.slice(at + 1).trim() };
    });

const matchRows = (text: string, host: RemoteHost, dataset: ImportedDataset): CommandCandidate[] => {
  const match = MATCH_RE.exec(text);
  if (!match) return [];
  const resolution = resolveImportedMatchTerms([dataset], { type: match[1]!, filters: parseFilters(match[2]!) });
  if (!resolution.type || resolution.unresolved.length > 0 || resolution.predicates.length === 0) return [];

  // `find nodes where community: X` is exactly the community row.
  const [only] = resolution.predicates;
  if (
    resolution.predicates.length === 1 &&
    only?.kind === "entity" &&
    only.property.id === "community_name" &&
    isAnyKind(resolution.type.label)
  ) {
    const community = dataset.index.communities.get(only.value.label.toLowerCase());
    if (community) return [communityRow(text, host, community)];
  }

  const limit = Math.min(MATCH_LIMIT_MAX, Math.max(1, Number(match[3] ?? MATCH_LIMIT_MAX)));
  const operation: RemoteOperation = { kind: "match", type: resolution.type, predicates: resolution.predicates, limit };
  const where = match[2]!.trim();
  return [
    row({
      text,
      host,
      proposal: proposalForPlan(planFor(host, operation), `${resolution.type.label} where ${where} in ${host.sourceName}`),
      label: `Find ${resolution.type.label} where ${where} in ${host.sourceName}`,
      variant: `match:${text.toLowerCase()}`,
      action: "find",
    }),
  ];
};

const pathRows = (text: string, host: RemoteHost, dataset: ImportedDataset): CommandCandidate[] => {
  const path = PATH_RE.exec(text);
  if (!path) return [];
  const from = resolveExact(dataset, path[1]!);
  const to = resolveExact(dataset, path[2]!);
  if (!from || !to) return [];
  return [
    row({
      text,
      host,
      proposal: pathProposal(host, { sources: [from], targets: [to] }),
      label: `Path ${from.label} → ${to.label} in ${host.sourceName}`,
      variant: `path:${from.id}:${to.id}`,
      action: "path",
    }),
  ];
};

const lookupRow = (text: string, host: RemoteHost, entity: ResolvedEntity, depth: 0 | 1 | 2): CommandCandidate =>
  row({
    text,
    host,
    proposal: proposalForPlan(
      planFor(host, { kind: "lookup", entity, depth, direction: "both", limit: LOOKUP_LIMIT_DEFAULT }),
      lookupExplanation(entity.label, depth, host.sourceName),
    ),
    label:
      depth === 0
        ? `Find ${entity.label} in ${host.sourceName}`
        : `Find ${entity.label} and its neighbors in ${host.sourceName}`,
    variant: `lookup:${entity.id}:${depth}`,
    action: "find",
  });

const lookupRows = (text: string, host: RemoteHost, dataset: ImportedDataset): CommandCandidate[] => {
  const lookup = LOOKUP_RE.exec(text);
  if (!lookup || MATCH_RE.test(text)) return [];
  const entity = resolveExact(dataset, lookup[1]!);
  if (!entity) return [];
  const depth = Number(lookup[2] ?? 0) as 0 | 1 | 2;
  return [lookupRow(text, host, entity, depth)];
};

/** A bare name: nodes named exactly that, then (3+ characters) names starting with it. */
const nameRows = (text: string, host: RemoteHost, dataset: ImportedDataset): CommandCandidate[] => {
  if (VERB_RE.test(text)) return [];
  const key = text.toLowerCase();
  const labels =
    key.length >= NAME_PREFIX_MIN_CHARS
      ? labelsWithPrefix(dataset, key, NAME_PREFIX_ROWS)
      : dataset.index.byLabel.has(key)
        ? [key]
        : [];
  return labels.flatMap((label) => {
    const entity = resolveExact(dataset, label);
    return entity ? [lookupRow(text, host, entity, 0)] : [];
  });
};

export const importedCommandRows = (
  input: string,
  host: RemoteHost,
  dataset: ImportedDataset,
): CommandCandidate[] => {
  const text = input.trim();
  if (!text) return [];
  return [
    ...communityRows(text, host, dataset),
    ...matchRows(text, host, dataset),
    ...pathRows(text, host, dataset),
    ...lookupRows(text, host, dataset),
    ...nameRows(text, host, dataset),
  ];
};
