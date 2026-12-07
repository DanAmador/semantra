import type { GroupingFactEntry } from "@/entities/query/model/grouping";

/**
 * The slice of the graph a Grouping reads, as plain data: the derivation reads it off the
 * brain once per topology version (`activeGroupings.ts`), and tests pass a parsed sample
 * straight in. Framework-free.
 */

export interface GroupingNodeInput {
  id: string;
  label?: string | null;
  /** The node's kind (Graphify's `file_type`). */
  type?: string | null;
  properties?: Readonly<Record<string, unknown>> | null;
  /** The Dataset the node came from. */
  sourceId?: string | null;
  /**
   * The brain node's own attributes (a reference, not a copy), so the `order` key reads a field
   * exactly as the hide filter does (`readField`). Absent, the key reads this input object.
   */
  attributes?: Readonly<Record<string, unknown>>;
}

export interface GroupingLinkInput {
  source: string;
  target: string;
  /** The link's relation (Graphify's `relation`). */
  type?: string | null;
}

export interface GroupingGraphInput {
  nodes: readonly GroupingNodeInput[];
  links: readonly GroupingLinkInput[];
  /**
   * The Graph facts there are (#216), as the key vocabulary offers them; absent means none. Only
   * their names: each is worked out when a key reads it (`GroupingMembershipOptions.fact`).
   */
  facts?: readonly GroupingFactEntry[];
}

/** The field name that reads a node's kind rather than a property. */
export const KIND_FIELD = "kind";

/** A usable scalar as a trimmed string; null, empty, objects and non-finite numbers are no value. */
export const scalarValue = (raw: unknown): string | null => {
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : null;
  if (typeof raw === "boolean") return String(raw);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
};

/** A category field's value on a node: `kind` is the node's kind, anything else a property. */
export const fieldValue = (node: GroupingNodeInput, field: string): string | null =>
  field === KIND_FIELD ? scalarValue(node.type) : scalarValue(node.properties?.[field]);

/**
 * The directory levels of a node's path, outermost first (`src/services/x.ts` gives `src`,
 * `src/services`); `[]` for a file at the top of the tree; null when the node has no path.
 * Splits exactly like `deriveHierarchy`'s path reader.
 */
export const directoryLevels = (node: GroupingNodeInput, pathField: string): string[] | null => {
  const raw = scalarValue(node.properties?.[pathField]);
  if (!raw) return null;
  const segments = raw.split(/[\\/]+/).filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.length === 0) return null;
  const dirs = segments.slice(0, -1);
  return dirs.map((_, index) => dirs.slice(0, index + 1).join("/"));
};
