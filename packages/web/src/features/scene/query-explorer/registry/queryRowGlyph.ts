import { CirclePlus, Folder, Layers, Waypoints, type LucideIcon } from "lucide-react";

import type { QueryListItem } from "./useQueryRegistry";

import { queryRole } from "@/entities/query/model/queryOrigin";

/**
 * Visual family of a registry row. The toggle icon's *shape* encodes this so the
 * type tag could be dropped — a selection reads as stacked layers, a connector
 * path as waypoints, a neighbourhood expand as a "+".
 */
export type RowKind = "selection" | "path" | "expand" | "default";

export const rowKind = (item: QueryListItem): RowKind => {
  if (queryRole(item) === "selection") return "selection";
  // Handles are stable (`@wikidatapath…`, `@wikidata_expand_…`); the label is
  // the human-facing fallback before any rename.
  const handle = (item.handle ?? "").toLowerCase();
  if (handle.includes("path") || item.label.startsWith("Path:")) return "path";
  if (handle.includes("expand") || item.label.startsWith("Expand")) return "expand";
  return "default";
};

export const ROW_ICON: Record<RowKind, LucideIcon> = {
  selection: Layers,
  path: Waypoints,
  expand: CirclePlus,
  default: Folder,
};

/**
 * Label with the now-redundant type word stripped — the icon carries it. Only
 * trims the connector's own auto-generated prefixes, so a user-renamed row keeps
 * its label verbatim.
 */
export const rowDisplayLabel = (item: QueryListItem): string => {
  switch (rowKind(item)) {
    case "path":
      return item.label.replace(/^Path:\s*/, "");
    case "expand":
      return item.label.replace(/^Expand\s+/, "");
    default:
      return item.label;
  }
};

/**
 * A selection/system-origin row that has never resolved anything (PG5): "not run" plus a
 * "0 nodes"-shaped summary on a row the user never explicitly created reads as pure engine
 * leak, not a status worth announcing. The row itself still lists (contract: the Scene
 * Queries panel names everything on screen); only the status badge and count-shaped summary
 * text are suppressed. Once the row resolves at least one node/edge it renders exactly as
 * any other row again.
 */
export const isNeverRunEngineRow = (item: QueryListItem): boolean =>
  (rowKind(item) === "selection" || item.system) && item.status === "not-run";

/**
 * The word a person reads for a row's kind (its `badge`), on the kind chips and in a row's second
 * line (ticket 072): the engine's names for a query over the Scene's nodes, a Query folder and a
 * Similar query are not theirs. Any other badge is already a plain word (`hide`, `path`, `group by`).
 */
const LANE_WORDS: Readonly<Record<string, string>> = {
  pipeline: "find",
  compound: "folder",
  sink: "similar",
};

export const laneWord = (badge: string): string => LANE_WORDS[badge] ?? badge;
