/**
 * How the assembled suggestion list is grouped for rendering. Pure; the list component
 * renders whatever comes back without reordering or re-splitting it.
 *
 * Notes, actions and Ask each stand under a line of their own. Within the rest there is one more
 * grouped case: a committed entity with no action asked of it yet. Its
 * default action (bring it into the scene) leads, and the property rows below it are a
 * DIFFERENT offer, not more of the same list. Unlabelled they read as the whole answer to
 * "I typed a thing and pressed Enter", which is how a first-timer ends up staring at a list
 * of film properties for a volcano.
 */
import { ACTION_HEADING, isActionRow } from "./actionRows";
import { isBrandedEntityRow, lookedUpBy } from "./oneEnterLookup";
import { isSceneNodeRow, SCENE_NODE_HEADING } from "./sceneNodeRows";
import { isVaultNoteRow } from "./startRows";

import type { CommandCandidate } from "@/entities/query/command/text";
import { isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { isAskRow } from "@/features/query-planner/askRow";
import { isEmbedded } from "@/shared/host/currentHost";

/** Id prefix of a property-phrase pick (see `tripleSlotSuggestions`). */
const PROPERTY_ROW_PREFIX = "triple-property-";

/**
 * Heading over the property rows. Plain language on purpose: no em dash (standing owner
 * ruling on user-visible copy) and none of "slot" / "predicate" / "triple", which are
 * engine words the person reading this has never seen.
 */
export const CONNECT_GROUP_HEADING = "Or connect it to something";

export interface PaletteRowGroup {
  /** React key; also the group's identity for tests. */
  key: string;
  /** Rendered as the group's heading; absent means an unlabelled group. */
  heading?: string;
  rows: CommandCandidate[];
}

/** Everything that is not the grouped case: one unlabelled group, order untouched. */
const singleGroup = (suggestions: readonly CommandCandidate[]): PaletteRowGroup[] => [
  { key: "all", rows: [...suggestions] },
];

/**
 * Splits `suggestions` into the groups the list renders, preserving order. Safe to call
 * unconditionally: anything but the grouped case comes back as one unlabelled group.
 *
 * The split is deliberately SHAPE-STABLE across the proposal row arriving. cmdk re-selects
 * the first item whenever the currently selected item unmounts, and moving a row from one
 * `CommandGroup` to another unmounts it — so a split that only appeared once the proposal
 * resolved would knock the user's own selection off the row they had arrowed to, which is
 * the exact defect this card exists to fix. Both groups therefore exist from the moment any
 * property row does; only the heading waits for something to be "or" about.
 */
export const paletteRowGroups = (
  suggestions: readonly CommandCandidate[],
  /** The source the palette's entity search runs against, to name over its results (#80). */
  sourceName?: string,
  /** Nothing is typed: the notes at the top are the open one and the recent ones. */
  untyped = false
): PaletteRowGroup[] => {
  // Runs of the same kind of row, in the order they came: the Scene's own nodes and the app's actions
  // each get a line that names them, and what is between them is the parser's and the source's (#80).
  const groups: PaletteRowGroup[] = [];
  for (let from = 0; from < suggestions.length; ) {
    const kind = kindOf(suggestions[from]);
    let to = from + 1;
    while (to < suggestions.length && kindOf(suggestions[to]) === kind) to += 1;
    const rows = suggestions.slice(from, to);
    const again = groups.some(({ key }) => key === kind) ? `:${from}` : "";
    if (kind === "scene") {
      groups.push({ key: `scene${again}`, heading: untyped ? (isEmbedded() ? "Notes" : "Recent") : SCENE_NODE_HEADING, rows });
    } else if (kind === "action") groups.push({ key: `action${again}`, heading: ACTION_HEADING, rows });
    else if (kind === "ask") groups.push({ key: `ask${again}`, ...(from > 0 ? { heading: ASK_GROUP_HEADING } : {}), rows });
    else groups.push(...sourceRowGroups(rows, sourceName).map((group) => (groups.some(({ key }) => key === group.key) ? { ...group, key: `${group.key}:${from}` } : group)));
    from = to;
  }
  return groups;
};

const kindOf = (row: CommandCandidate): "scene" | "action" | "ask" | "rest" =>
  isSceneNodeRow(row) || isVaultNoteRow(row) ? "scene" : isActionRow(row) ? "action" : isAskRow(row) ? "ask" : "rest";

/** The source's leading search results under the line that names it; the rest as `rowGroups` has it. */
const sourceRowGroups = (
  suggestions: readonly CommandCandidate[],
  sourceName: string | undefined
): PaletteRowGroup[] => {
  const hitsEnd = suggestions.findIndex((row) => !isBrandedEntityRow(row) && !row.id.startsWith("wikidata-search:"));
  const end = hitsEnd === -1 ? suggestions.length : hitsEnd;
  if (!sourceName || end === 0) return rowGroups(suggestions);
  return [
    { key: "source", heading: isEmbedded() && isImportedDatasetId(lookedUpBy(suggestions[0]!)?.sourceId) ? "Notes" : `From ${sourceName}`, rows: suggestions.slice(0, end) },
    ...(end < suggestions.length ? rowGroups(suggestions.slice(end)) : []),
  ];
};

/** Heading over the planner's Ask row. */
export const ASK_GROUP_HEADING = "Or ask in plain words";

/** The rows' groups (see `paletteRowGroups`). */
const rowGroups = (
  suggestions: readonly CommandCandidate[]
): PaletteRowGroup[] => {
  const firstProperty = suggestions.findIndex((row) => row.id.startsWith(PROPERTY_ROW_PREFIX));
  if (firstProperty === -1) return singleGroup(suggestions);
  const lead = suggestions.slice(0, firstProperty);
  const properties = suggestions.slice(firstProperty);
  // Order is never rearranged: a property row mixed in among other rows falls back to the
  // flat list rather than being hoisted out of the position the ranking put it in.
  if (!properties.every((row) => row.id.startsWith(PROPERTY_ROW_PREFIX))) {
    return singleGroup(suggestions);
  }
  return [
    { key: "default-action", rows: lead },
    {
      key: "connect",
      // No default action above them yet means nothing to say "or" about.
      ...(lead.length > 0 ? { heading: CONNECT_GROUP_HEADING } : {}),
      rows: properties,
    },
  ];
};
