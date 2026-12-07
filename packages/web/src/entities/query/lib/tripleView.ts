import type { BrainNodeAttributes, BrainLinkAttributes, RawGraphPayload } from "@/entities/brain/model/graphologyBrain.types";
import { normalizeWhitespace } from "@/shared/lib/formatting";

/**
 * Canonical triple read-model: derives a normalized `Triple[]` view over the graphology
 * brain's nodes/links so `<TriplesTable>`, node-details, and Extract all read one shape.
 * Data-only and React-free.
 */

/** One endpoint of a triple — a node the table can render and navigate to. */
export interface TripleNodeRef {
  id: string;
  label: string;
  type: string | null;
}

export type TripleKind = "property" | "relation";

/**
 * A normalized graph triple. `relation` triples link two nodes (object is a
 * navigable `TripleNodeRef`); `property` triples attach a literal to a node
 * (object is null, the literal lives in `value`).
 */
export interface Triple {
  /** Stable key for React lists / de-duplication. */
  id: string;
  kind: TripleKind;
  subject: TripleNodeRef;
  /** Human-readable predicate — a datatype-property name or an edge type. */
  predicate: string;
  /** Relation triples only: the object node (clickable / navigable). */
  object: TripleNodeRef | null;
  /** Property triples only: the literal rendered in the Object column. */
  value: string | null;
  /**
   * Property triples only (optional): a datatype/range label for the literal (e.g.
   * ontology `rdfs:range`), rendered as a badge. Left undefined by the pure producers;
   * applied by the feature layer where the schema is available.
   */
  valueType?: string | null;
}

/** Property keys that are internal plumbing, never user-facing triples. */
const HIDDEN_PROPERTY_KEYS = new Set([
  "sourceId",
  "wikidataUrl",
  "provenanceRunIds",
  "extractedAttributes",
  "summary",
  "facts",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const trimmed = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const next = value.trim();
  return next.length > 0 ? next : null;
};

/**
 * "prop_name" / "camelCase" → "Prop Name". Title-cases every word (not just the
 * string's first character) so property predicates and relation predicates
 * (edge types, which may arrive space- or underscore-separated, e.g. from
 * Wikidata) land on one shared casing convention. Exported so every surface
 * that falls back to a raw property/edge key (the Node Details panel's triples
 * among them) humanizes through this single function rather than keeping a
 * divergent copy.
 */
export const humanizePredicate = (value: string): string =>
  normalizeWhitespace(
    value
      .replace(/[_-]+/g, " ")
      .replace(/([a-z\d])([A-Z])/g, "$1 $2")
  ).replace(/(^|\s)([a-z])/g, (_match, sep: string, char: string) => `${sep}${char.toUpperCase()}`);

/**
 * True when a formatted value carries no real content for a reader: empty,
 * whitespace-only, or built entirely from the ", " separators `formatValue`
 * joins array items with (e.g. `["", ""]` formats to `", "`). This is
 * intentionally general, not a two-item special case: any string composed
 * solely of commas and whitespace — regardless of how many separators or
 * items produced it — counts as blank. It renders the same failure mode as
 * a genuinely empty string — a predicate chip with punctuation pointing at
 * nothing — so it gets the same treatment: no triple.
 */
const isBlankFormattedValue = (formatted: string): boolean =>
  formatted.replace(/[,\s]/g, "").length === 0;

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    // Sparse arrays (common in Wikidata payloads, e.g. `[null, "a"]`) are common enough
    // that blank items must be dropped *before* joining — otherwise a blank item still
    // contributes its ", " separator and the array formats to something like ", a" or
    // "a, , b": a dangling comma pointing at nothing, the same failure mode
    // `isBlankFormattedValue` exists to catch at the whole-value level, just one level
    // deeper (per-item instead of per-triple).
    return value
      .map((item) => formatValue(item))
      .filter((formatted) => !isBlankFormattedValue(formatted))
      .join(", ");
  }
  if (isRecord(value)) {
    try {
      return JSON.stringify(value);
    } catch {
      return "[unserializable]";
    }
  }
  return String(value);
};

const nodeRef = (id: string, attrs: BrainNodeAttributes | undefined): TripleNodeRef => ({
  id,
  label: trimmed(attrs?.label) ?? id,
  type: trimmed(attrs?.type),
});

/**
 * The user-facing data properties for a node: prefer `properties.extractedAttributes`
 * when present (mirrors NodeDetails' Data Properties), else the top-level
 * `properties` minus internal plumbing keys. Values come back pre-formatted, and
 * any entry whose formatted value is blank (see `isBlankFormattedValue`) is
 * dropped here rather than surviving into a triple with nothing to show — the
 * filter runs on the formatted value, not the raw one, because a raw value can
 * be a non-empty container (e.g. `[]`, `[null]`) that formats to nothing.
 */
const dataPropertyEntries = (
  attrs: BrainNodeAttributes,
): Array<[string, string]> => {
  const properties = isRecord(attrs.properties) ? attrs.properties : {};
  const extracted = isRecord(properties.extractedAttributes)
    ? properties.extractedAttributes
    : null;

  const source = extracted ?? properties;
  const entries: Array<[string, string]> = [];
  for (const [name, value] of Object.entries(source)) {
    if (!extracted && HIDDEN_PROPERTY_KEYS.has(name)) continue;
    const formatted = formatValue(value);
    if (isBlankFormattedValue(formatted)) continue;
    entries.push([name, formatted]);
  }
  return entries;
};

/**
 * Translate a single node's properties into property triples
 * (subject = node, predicate = property name, object = literal value). Pure —
 * needs only the node's attributes, no graph access.
 */
export const nodeTriples = (node: BrainNodeAttributes): Triple[] => {
  const subject = nodeRef(node.id, node);
  return dataPropertyEntries(node).map(([name, value]) => ({
    id: `${subject.id}|${name}`,
    kind: "property",
    subject,
    predicate: humanizePredicate(name),
    object: null,
    value,
  }));
};

/**
 * Does this node belong to `sourceId`? Matches the source itself and any
 * compound sub-source (`<sourceId>:<kind>` spawned slices). Source ids are UUIDs,
 * so the `:`-guarded prefix never collides across sources.
 */
const belongsToSource = (nodeSourceId: unknown, sourceId: string): boolean => {
  if (typeof nodeSourceId !== "string") return false;
  return nodeSourceId === sourceId || nodeSourceId.startsWith(`${sourceId}:`);
};

/**
 * The minimal graphology surface `deriveSourceTriples` needs. Declared here so
 * the derivation is a pure, unit-testable function over any graph view —
 * decoupled from the brain's async ingest pipeline.
 */
export interface TripleGraphView {
  forEachNode(cb: (id: string, attrs: BrainNodeAttributes) => void): void;
  forEachEdge(
    cb: (
      edgeKey: string,
      attrs: BrainLinkAttributes,
      source: string,
      target: string,
    ) => void,
  ): void;
}

/**
 * Pure core (testable): derive a source's `Triple[]` from any graph view — every
 * owned node's data properties as property triples, plus every edge among those
 * nodes as a relation triple (subject → predicate(edge type) → object node).
 */
export const deriveSourceTriples = (
  graph: TripleGraphView,
  sourceId: string,
): Triple[] => {
  const owned = new Set<string>();
  const attrsById = new Map<string, BrainNodeAttributes>();
  graph.forEachNode((id, attrs) => {
    if (!belongsToSource(attrs?.sourceId, sourceId)) return;
    owned.add(id);
    attrsById.set(id, attrs);
  });

  const triples: Triple[] = [];

  // Property triples — every data property of every owned node.
  for (const id of owned) {
    const attrs = attrsById.get(id);
    if (attrs) triples.push(...nodeTriples(attrs));
  }

  // Relation triples — every edge whose endpoints are both owned by the source.
  graph.forEachEdge((edgeKey, edgeAttrs, source, target) => {
    if (!owned.has(source) || !owned.has(target)) return;
    const predicate = humanizePredicate(trimmed(edgeAttrs?.type) ?? "related to");
    triples.push({
      id: edgeKey,
      kind: "relation",
      subject: nodeRef(source, attrsById.get(source)),
      predicate,
      object: nodeRef(target, attrsById.get(target)),
      value: null,
    });
  });

  return triples;
};

/**
 * Derive `Triple[]` from a stored `RawGraphPayload`, independent of the live scene;
 * every node is treated as owned, so there is no `sourceId` filter.
 */
export const triplesFromPayload = (payload: RawGraphPayload): Triple[] => {
  const attrsById = new Map<string, BrainNodeAttributes>();
  for (const node of payload.nodes) {
    attrsById.set(String(node.id), node as unknown as BrainNodeAttributes);
  }

  const triples: Triple[] = [];
  for (const attrs of attrsById.values()) {
    triples.push(...nodeTriples(attrs));
  }

  for (const link of payload.links) {
    const source = String(link.source);
    const target = String(link.target);
    const predicate = humanizePredicate(
      trimmed((link as { type?: unknown }).type) ?? "related to",
    );
    triples.push({
      id: String(link.id),
      kind: "relation",
      subject: nodeRef(source, attrsById.get(source)),
      predicate,
      object: nodeRef(target, attrsById.get(target)),
      value: null,
    });
  }

  return triples;
};
