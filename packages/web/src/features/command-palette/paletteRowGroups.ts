/**
 * How the assembled suggestion list is grouped for rendering. Pure; the list component
 * renders whatever comes back without reordering or re-splitting it.
 *
 * NOT the list component's only splitting rule: `PaletteSuggestionList` still owns the
 * empty-scene primary/Advanced split inline, and only falls through to this module
 * afterwards. The two are mutually exclusive by branch (that one needs an empty query and
 * an empty scene; this one needs a committed entity's default-action row), so they cannot
 * both apply to one list, but this module is not the whole story about grouping.
 *
 * The one grouped case today: a committed entity with no action asked of it yet. Its
 * default action (bring it into the scene) leads, and the property rows below it are a
 * DIFFERENT offer, not more of the same list. Unlabelled they read as the whole answer to
 * "I typed a thing and pressed Enter", which is how a first-timer ends up staring at a list
 * of film properties for a volcano.
 */
import { entityPinOf, isOneEnterRow, isPendingEntityRow } from "./oneEnterLookup";
import { isSceneNodeRow, SCENE_NODE_HEADING } from "./sceneNodeRows";

import type { CommandCandidate } from "@/entities/query/command/text";
import { isAskRow } from "@/features/query-planner/askRow";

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
  sceneHeading = SCENE_NODE_HEADING
): PaletteRowGroup[] => {
  // #80: the Scene's own nodes lead in a section of their own, and the source's results follow
  // under a line that names it, so a name typed after loading a file is not read as the source's.
  const scene = suggestions.findIndex((row) => !isSceneNodeRow(row));
  const sceneEnd = scene === -1 ? suggestions.length : scene;
  if (sceneEnd > 0) {
    return [
      { key: "scene", heading: sceneHeading, rows: suggestions.slice(0, sceneEnd) },
      ...(sceneEnd < suggestions.length ? sourceRowGroups(suggestions.slice(sceneEnd), sourceName) : []),
    ];
  }
  return sourceRowGroups(suggestions, sourceName);
};

/** A connector's entity search hit, in any of the states the palette brands it with. */
const isConnectorEntityRow = (row: CommandCandidate): boolean =>
  row.id.startsWith("wikidata-search:") ||
  isOneEnterRow(row) ||
  isPendingEntityRow(row) ||
  entityPinOf(row) !== undefined;

/** The source's leading search results under the line that names it; the rest as `askRowGroups` has it. */
const sourceRowGroups = (
  suggestions: readonly CommandCandidate[],
  sourceName: string | undefined
): PaletteRowGroup[] => {
  const hitsEnd = suggestions.findIndex((row) => !isConnectorEntityRow(row));
  const end = hitsEnd === -1 ? suggestions.length : hitsEnd;
  if (!sourceName || end === 0) return askRowGroups(suggestions);
  return [
    { key: "source", heading: `From ${sourceName}`, rows: suggestions.slice(0, end) },
    ...(end < suggestions.length ? askRowGroups(suggestions.slice(end)) : []),
  ];
};

const askRowGroups = (suggestions: readonly CommandCandidate[]): PaletteRowGroup[] => {
  // The planner's Ask row is always last and is a different offer from every row above it, so
  // it is a group of its own: the groups above form as if it were not there.
  const last = suggestions[suggestions.length - 1];
  if (last && isAskRow(last)) {
    const rest = suggestions.slice(0, -1);
    // Alone, it needs no heading: there is nothing above it to be "or" about.
    return rest.length > 0
      ? [...rowGroups(rest), { key: "ask", heading: ASK_GROUP_HEADING, rows: [last] }]
      : [{ key: "ask", rows: [last] }];
  }
  return rowGroups(suggestions);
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
