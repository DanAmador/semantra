import { subgraph, type ImportedDataset } from "./datasetGraph";
import { ImportedFileError } from "./errors";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import type {
  MatchPredicate,
  MatchTermResolution,
  NumericMatchOp,
  ResolvedEntity,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";

/**
 * `find <kind> where <field>: <value>` over imported files. Kinds are the file's own
 * node kinds (Graphify `file_type`), and fields are node properties, so communities
 * are queryable: `find nodes where community: EPUB Bible Import`.
 *
 * Resolved terms keep an empty id so the printed query reads as typed
 * (`community:EPUB Bible Import`, not `... (EPUB Bible Import)`) and re-parses to the
 * same plan.
 */

/** Type words meaning "any kind of node". */
const ANY_KIND_WORDS = new Set(["node", "nodes", "any", "anything", "all", "everything", "thing", "things", "item", "items", "*"]);

/** Match fields people type, mapped to the node field they read. */
const FIELD_ALIASES: Readonly<Record<string, string>> = {
  kind: "kind",
  type: "kind",
  file_type: "kind",
  label: "label",
  name: "label",
  file: "source_file",
  path: "source_file",
  source_file: "source_file",
  community_name: "community_name",
};

/** Community words: a number reads the community id, text reads its name. */
const CLUSTER_WORDS = new Set(["community", "cluster", "group"]);

const unquote = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.length >= 2 && /^(["']).*\1$/.test(trimmed) ? trimmed.slice(1, -1).trim() : trimmed;
};

/** Whether a match type word means "any kind of node" (`nodes`, `anything`, ...). */
export const isAnyKind = (label: string): boolean => ANY_KIND_WORDS.has(label.trim().toLowerCase());

/** A dataset kind matching `text`, forgiving case and a plural `s`. */
const findKind = (datasets: readonly ImportedDataset[], text: string): string | undefined => {
  const wanted = text.trim().toLowerCase();
  for (const dataset of datasets) {
    for (const kind of Object.keys(dataset.stats.kindCounts)) {
      const lower = kind.toLowerCase();
      if (lower === wanted || `${lower}s` === wanted) return kind;
    }
  }
  return undefined;
};

const sameText = (a: unknown, b: string): boolean =>
  a !== null && a !== undefined && String(a).toLowerCase() === b.toLowerCase();

/** Does any dataset have this field (O(1) per dataset, from the value index)? */
const anyDatasetHasField = (datasets: readonly ImportedDataset[], field: string): boolean =>
  datasets.some((dataset) => dataset.index.fieldValues.has(field));

/** Does any dataset have this value for the field (case-insensitive, O(1) per dataset)? */
const anyDatasetHasValue = (datasets: readonly ImportedDataset[], field: string, value: string): boolean =>
  datasets.some((dataset) => dataset.index.fieldValues.get(field)?.has(value.toLowerCase()) ?? false);

const compareNumber = (raw: unknown, op: NumericMatchOp, value: number): boolean => {
  if (raw === null || raw === undefined || raw === "") return false;
  const number = Number(raw);
  if (!Number.isFinite(number)) return false;
  switch (op) {
    case "=": return number === value;
    case ">": return number > value;
    case ">=": return number >= value;
    case "<": return number < value;
    case "<=": return number <= value;
  }
};

/**
 * `parseRemoteQuery` splits filters on `:` or a numeric operator. `community = "X"`
 * reaches here as a bare field, so the `=` form is split here too.
 */
const normalizeFilter = (filter: {
  field: string;
  value: string;
  op?: NumericMatchOp;
}): { field: string; value: string; op?: NumericMatchOp } => {
  if (filter.value || filter.op) return { ...filter, field: filter.field.trim(), value: unquote(filter.value) };
  const at = filter.field.indexOf("=");
  if (at === -1) return { field: filter.field.trim(), value: "" };
  return { field: filter.field.slice(0, at).trim(), value: unquote(filter.field.slice(at + 1)) };
};

/** Which node field a typed field name reads, or undefined when no imported node has it. */
const resolveFieldKey = (
  datasets: readonly ImportedDataset[],
  field: string,
  numeric: boolean,
): string | undefined => {
  const lower = field.toLowerCase();
  if (CLUSTER_WORDS.has(lower)) return numeric ? "community" : "community_name";
  const alias = FIELD_ALIASES[lower];
  if (alias) return alias;
  return anyDatasetHasField(datasets, field) ? field : undefined;
};

export const resolveImportedMatchTerms = (
  datasets: readonly ImportedDataset[],
  input: {
    type: string;
    filters: ReadonlyArray<{ field: string; value: string; op?: NumericMatchOp }>;
  },
): MatchTermResolution => {
  const unresolved: UnresolvedTerm[] = [];
  const typeText = unquote(input.type);
  let type: ResolvedEntity | undefined;
  if (isAnyKind(typeText)) {
    type = { id: "", label: typeText };
  } else {
    const kind = findKind(datasets, typeText);
    if (kind) type = { id: "", label: kind };
    else unresolved.push({ role: "type", text: typeText });
  }

  const predicates: MatchPredicate[] = [];
  for (const raw of input.filters) {
    const filter = normalizeFilter(raw);
    const numericValue = Number(filter.value);
    const numeric = filter.op !== undefined || (filter.value !== "" && Number.isFinite(numericValue));
    const key = resolveFieldKey(datasets, filter.field, numeric);
    if (!key || !filter.value) {
      unresolved.push({ role: "property", text: filter.field || raw.field });
      continue;
    }
    const property = { id: key, label: filter.field };
    if (numeric) {
      predicates.push({ kind: "number", property, op: filter.op ?? "=", value: numericValue });
      continue;
    }
    if (!anyDatasetHasValue(datasets, key, filter.value)) {
      unresolved.push({ role: "entity", text: filter.value });
      continue;
    }
    predicates.push({ kind: "entity", property, value: { id: "", label: filter.value } });
  }

  return { ...(type ? { type } : {}), predicates, unresolved };
};

/**
 * Nodes of the plan's kind that satisfy every predicate (up to `limit`), with their links.
 * Terms resolve against every imported file, but a plan runs on one: a kind or value
 * that file doesn't have is an error that says so, not a silently empty result.
 */
export const matchPayload = (
  dataset: ImportedDataset,
  operation: { type: ResolvedEntity; predicates: readonly MatchPredicate[]; limit: number },
): RawGraphPayload => {
  const anyKind = isAnyKind(operation.type.label);
  if (!anyKind && !dataset.index.fieldValues.get("kind")?.has(operation.type.label.toLowerCase())) {
    throw new ImportedFileError(`${dataset.name} has no "${operation.type.label}" nodes.`);
  }
  for (const predicate of operation.predicates) {
    if (predicate.kind !== "entity") continue;
    if (!dataset.index.fieldValues.get(predicate.property.id)?.has(predicate.value.label.toLowerCase())) {
      throw new ImportedFileError(`"${predicate.value.label}" is not in ${dataset.name}.`);
    }
  }
  // Read from the compact index, node by node (#268): only the nodes matched are made.
  const { compact } = dataset.index;
  const matched = new Set<string>();
  for (let node = 0; node < compact.nodeCount; node += 1) {
    if (matched.size >= operation.limit) break;
    if (!anyKind && !sameText(compact.fieldValue(node, "kind"), operation.type.label)) continue;
    const passes = operation.predicates.every((predicate) => {
      const value = compact.fieldValue(node, predicate.property.id);
      return predicate.kind === "number"
        ? compareNumber(value, predicate.op, predicate.value)
        : sameText(value, predicate.value.label);
    });
    if (passes) matched.add(compact.sceneId(node));
  }
  return subgraph(dataset, matched);
};
