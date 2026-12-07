/**
 * The Blueprint of a Dataset (CONTEXT.md): the kinds of nodes and relations it contains, what
 * each relation connects, and each relation's character. Plain JSON, so it can be saved with
 * the Dataset and compared across runs.
 */

/** The name given to nodes without a kind and links without a relation. */
export const BLUEPRINT_NO_NAME = "";

export type FieldType = "string" | "number" | "boolean" | "array" | "object";

/**
 * What a field means:
 * - `id`: equals the node's own id;
 * - `label`: the node's display name;
 * - `category`: a few values that sort nodes into groups;
 * - `reference`: other nodes' ids (a parent, a list of dependencies);
 * - `path`: slash-separated strings that share a start (`src/lib/a.ts`);
 * - `text`: long free text;
 * - `number`: a measure;
 * - `position`: the node's place, `[x, y, z]`;
 * - `other`: none of the above.
 */
export type FieldRole =
  | "id"
  | "label"
  | "category"
  | "reference"
  | "path"
  | "text"
  | "number"
  | "position"
  | "other";

export interface FieldProfile {
  name: string;
  /** The most common type among the field's values. */
  type: FieldType;
  /** Distinct non-empty values; a list or object counts as one value. */
  distinct: number;
  /** Share of the nodes in scope (a kind, or the whole Dataset) with no value, 0 to 1. */
  nullRate: number;
  role: FieldRole;
  /** For a `reference`: the kind most of its values point at. */
  references?: string;
}

export interface BlueprintKind {
  name: string;
  /** The kind's Wikidata class id (`Q5`), when the data carries one; an RDF export uses it as the class's address. */
  wikidataId?: string;
  count: number;
  /** Fields this kind's nodes carry, by name. */
  fields: FieldProfile[];
}

/**
 * - `containment`: a parent holds its children (a file contains a class); it builds a Hierarchy;
 * - `dependency`: one node points at another (calls, imports);
 * - `similarity`: symmetric likeness (similar to, related to);
 * - `unknown`: the data cannot tell (an undirected file, and a name that gives no clue).
 */
export type RelationCharacter = "containment" | "dependency" | "similarity" | "unknown";

/** How many links of one relation go from nodes of one kind to nodes of another. */
export interface RelationPair {
  from: string;
  to: string;
  count: number;
}

/**
 * Which end of a containment link is the parent: `source` when links run parent to child
 * (a file contains a class), `target` when they run child to parent (an employee's
 * manager_id, a part's "part of").
 */
export type ParentEnd = "source" | "target";

interface RelationBase {
  name: string;
  /** The relation's Wikidata property id (`P50`), when the data carries one; an RDF export uses it as the property's address. */
  wikidataId?: string;
  count: number;
  /**
   * Kind to kind, most links first, as the links are stored. When the relation has no
   * direction, each pair is listed once with its kinds in name order.
   */
  pairs: RelationPair[];
  /** True for containment and dependency: the link reads from `from` to `to`. */
  directed: boolean;
}

export type BlueprintRelation =
  | (RelationBase & { character: "containment"; parentEnd: ParentEnd })
  | (RelationBase & { character: Exclude<RelationCharacter, "containment"> });

/** One stated "a `kind` is a kind of `parent`" (Wikidata subclass-of). */
export interface KindHierarchyLink {
  kind: string;
  parent: string;
}

export interface Blueprint {
  /** Most nodes first. */
  kinds: BlueprintKind[];
  /** Most links first. */
  relations: BlueprintRelation[];
  /** Every field, profiled across the whole Dataset, by name. */
  fields: FieldProfile[];
  /** Present only when the data states a hierarchy among kinds. */
  kindHierarchy?: KindHierarchyLink[];
}

/**
 * The input: any graph as plain nodes and links, whatever format it came from. `fields` is
 * the node's whole raw record, its id and label fields included.
 */
export interface BlueprintNode {
  id: string;
  /** The node's kind; null, undefined or empty when it has none. */
  kind?: string | null;
  fields: Readonly<Record<string, unknown>>;
}

export interface BlueprintLink {
  source: string;
  target: string;
  /** The link's relation; null, undefined or empty when it has none. */
  relation?: string | null;
}

export interface BlueprintGraph {
  nodes: readonly BlueprintNode[];
  links: readonly BlueprintLink[];
}

/**
 * What the Format adapter (or, later, the user's corrections) already knows. A hint wins over
 * what the data suggests.
 */
export interface BlueprintHints {
  /** Field name to role, from the adapter's Mapping (`community` is the cluster: a category). */
  fieldRoles?: Readonly<Record<string, FieldRole>>;
  /**
   * Kind name to field name to role, from a Mapping's corrections (`group` on a Part's
   * `fastener_predicted_label` makes it a category). Wins over `fieldRoles` in that kind's
   * profiles; the whole Dataset's profiles keep `fieldRoles`.
   */
  kindFieldRoles?: Readonly<Record<string, Readonly<Record<string, FieldRole>>>>;
  /** Relation name to character (Graphify: `contains` and `method` are containment). */
  relationCharacters?: Readonly<Record<string, RelationCharacter>>;
  /**
   * Relation name to its parent end, used when the relation is containment. Without one,
   * the data decides: `source` when each target has at most one parent, else `target` when
   * each source has at most one; `source` when both or neither hold.
   */
  parentEnds?: Readonly<Record<string, ParentEnd>>;
  /**
   * Whether a link's stored source-to-target order means something. `arbitrary` (a file that
   * says its links have no direction) leaves a relation `unknown` unless a hint or its name
   * says otherwise. Default `meaningful`.
   */
  linkDirection?: "meaningful" | "arbitrary";
  /** A hierarchy among kinds that the data states. */
  kindHierarchy?: readonly KindHierarchyLink[];
}
