// Pure visual-state reducers mapping interaction flags (hover, selection, etc.) to a single visual state; kept separate from AttributeAccumulator so precedence rules can be tested in isolation.
import { EdgeState } from "../Edges/edgeConstants";

import type { NodeVisualState } from "@/shared/types/visualState";

/** Full interaction flag set tracked per node. */
export interface NodeInteractionFlags {
  isPreviewed: boolean;
  isHighlighted: boolean;
  isHovered: boolean;
  isActive: boolean;
  isDimmed: boolean;
  isHidden: boolean;
  /** A stop of a shown path (#236): a ring over whatever state the node is in, not a state. */
  isPathStop: boolean;
}

/** Full interaction flag set tracked per edge. */
export interface EdgeInteractionFlags {
  isPreviewed: boolean;
  isHighlighted: boolean;
  isHovered: boolean;
  isActive: boolean;
  isDimmed: boolean;
  isHidden: boolean;
  /** On the route of a path Query that highlights (#152). */
  isPath: boolean;
}

/** Partial patch of node flags, as decoded from a graph event payload. */
export type NodeInteractionPatch = Partial<NodeInteractionFlags>;

/** Partial patch of edge flags, as decoded from a graph event payload. */
export type EdgeInteractionPatch = Partial<EdgeInteractionFlags>;

/** The flag keys tracked for nodes. */
export const NODE_INTERACTION_FLAG_KEYS = [
  "isHidden",
  "isActive",
  "isHovered",
  "isPreviewed",
  "isHighlighted",
  "isDimmed",
  "isPathStop",
] as const satisfies readonly (keyof NodeInteractionFlags)[];

/** The flag keys tracked for edges. */
export const EDGE_INTERACTION_FLAG_KEYS = [
  "isHidden",
  "isActive",
  "isHovered",
  "isPreviewed",
  "isHighlighted",
  "isDimmed",
  "isPath",
] as const satisfies readonly (keyof EdgeInteractionFlags)[];

/** Merges a patch onto the previous flag set (absent fields fall back to previous or `false`).
 * Returns `null` for a pure no-op so callers can early-return without touching state. */
export const mergeInteractionFlags = <T extends Record<keyof T, boolean>>(
  keys: readonly (keyof T)[],
  prev: T | undefined,
  patch: Partial<T>,
): T | null => {
  const base =
    prev ?? (Object.fromEntries(keys.map((k) => [k, false])) as T);
  const merged = { ...base } as T;
  let changed = prev === undefined;
  for (const key of keys) {
    const next = (patch[key] ?? base[key]) as T[keyof T];
    if (next !== base[key]) changed = true;
    merged[key] = next;
  }
  return changed ? merged : null;
};

/** Priority: hidden > active > hovered > previewed > dimmed > default. "previewed" collapses
 * two independent-lifecycle inputs (query highlight, hover preview) into one visual state. */
export const deriveNodeVisualState = (
  flags: NodeInteractionPatch,
): NodeVisualState => {
  if (flags.isHidden === true) return "hidden";
  if (flags.isActive === true) return "active";
  if (flags.isHovered === true) return "hovered";
  if (flags.isHighlighted === true || flags.isPreviewed === true)
    return "previewed";
  if (flags.isDimmed === true) return "dimmed";
  return "default";
};

/** Priority: hidden > active > hovered > previewed > dimmed > default. A route link (#231) reads
 * hidden > hovered > path > active > previewed > dimmed: a selection on it keeps the path look, so
 * a route never looks broken at a selected node. `resolveEdgeState` keeps the same order. */
export const deriveEdgeVisualState = (
  flags: EdgeInteractionPatch,
): EdgeState => {
  if (flags.isHidden === true) return EdgeState.HIDDEN;
  if (flags.isPath === true)
    return flags.isHovered === true ? EdgeState.HOVERED : EdgeState.PATH;
  if (flags.isActive === true) return EdgeState.ACTIVE;
  if (flags.isHovered === true) return EdgeState.HOVERED;
  if (flags.isHighlighted === true || flags.isPreviewed === true)
    return EdgeState.PREVIEWED;
  if (flags.isDimmed === true) return EdgeState.DIMMED;
  return EdgeState.DEFAULT;
};
