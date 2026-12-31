import type { Producer } from "./namedQuery";

// Unified query model: every query-like concept (traversals, kind-visibility toggles, selection
// layers, semantic sinks) is a `Query` (identity + producer) plus an `ActionBinding` (the
// appearance/behavior applied to its results), replacing several independent per-feature stores.

export interface Query {
  /** Stable internal UUID. Never shown or typed — the durable identity. */
  id: string;
  /** Stable reference token (normalized: lowercase, no spaces). E.g. "myquery" (used as @myquery) */
  handle: string;
  /** Editable display name. Free-text; does not affect refs or result ids. */
  label?: string;
  /** The computation backing the query (pipeline of AST nodes or generator leaf). */
  producer: Producer;
  /** Optional explicit override for result-registry ID. */
  resultId?: string;
}

export type BindingAction =
  | "label"
  | "highlight"
  | "dim"
  | "hide"
  | "expand"
  | "attract"
  | "hover"
  | "preview"
  | "select"
  /** A non-visual constraint: the query result is fixed in the simulation. */
  | "pin";

export interface ActionBinding {
  /** References a Query by its stable ID. */
  queryId: string;
  /** The behavior/appearance to apply to the resolved query results. */
  action: BindingAction;
  /** The target element type for the action (nodes, edges, or both). Defaults to "nodes". */
  target?: "nodes" | "edges" | "both";
  /** No later appearance binding repaints what this one matched. */
  final?: boolean;
  /** Parameters specific to the action (currently color, strength, radius for "attract"). */
  params?: {
    color?: string;
    strength?: number;
    radius?: number;
    position?: { x: number; y: number; z: number };
    shell?: {
      radius01?: number;
      kp01?: number;
      kd01?: number;
    };
    /** Projection focus depth (system "dim"/"hide" bindings); distinguishes byte-identical bindings so the store notifies on hops change. */
    hops?: number;
    /** Projection mode driving the binding action ("dim" | "hide" | "off"). */
    mode?: string;
    ranked?: boolean;
  };
  /** Non-destructive toggle to enable/disable the binding. */
  enabled: boolean;
  /** Who authored this binding: "user" (via UI/Composer) or "system" (e.g. kind toggles, selection layers). */
  origin: "user" | "system";
  /** Transient bindings (such as hover/preview states) are excluded from workspace serialization. */
  transient?: boolean;
}

// Architectural boundary: the grammar/parser (entities/query/command/text/*) translates raw
// text into NamedQuery structures; core execution (features/scene/derivation/*,
// entities/query/lib/*) evaluates those structures and is completely unaware of text/tokens/UI.
