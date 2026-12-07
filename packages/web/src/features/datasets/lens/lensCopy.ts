import type { RelationCharacter } from "@semantra/core";

import type { PluralMessage } from "@/features/datasets/drawer/datasetsCopy";

/**
 * The Blueprint's words (#159). Each label is one message with named slots, and a count's
 * plural forms are whole messages (`fillMessage` / `fillPlural` in `datasetsCopy.ts`), so a
 * translation replaces messages and never has fragments glued together in code. No em dashes.
 */
export const LENS_COPY = {
  /** The brand card's toggle. */
  toggle: "Blueprint",
  /** The Blueprint itself, as a landmark, and its title over the map. */
  lens: "Blueprint",
  /** What a screen reader hears on each kind. */
  kindMoveHint: "Press it to hide or show it in the Scene, open its context menu for its details, and use the arrow keys to move it.",
  /** Hands every moved kind back to the auto-layout. */
  resetLayout: "Reset layout",
  hide: "Hide the Blueprint",
  /** Saves a Dataset's Blueprint as an RDF file, for Protégé or any RDF tool. */
  exportRdf: "Export as RDF",
  exportTurtle: "Turtle (.ttl)",
  exportRdfXml: "RDF/XML (.owl)",
  exportFailed: "Could not export the Blueprint of {name}.",
  /** A kind's circle, as a screen reader hears it: "Part, 59 nodes". */
  kindButton: { one: "{name}, {count} node", other: "{name}, {count} nodes" },
  /** An arrow's chip on the map: "interference 66". */
  arrowChip: "{relation} {count}",
  arrowButton: {
    one: "{relation}, {count} link, {from} to {to}",
    other: "{relation}, {count} links, {from} to {to}",
  },
  /** The one loop that stands for more than two relations from a kind to itself: "3 within Part". */
  foldChip: "{relations} within {kind}",
  foldButton: {
    one: "{relations} relations within {kind}, {count} link",
    other: "{relations} relations within {kind}, {count} links",
  },
  /** Nodes that have no kind, and links that have no relation name. */
  noKind: "No kind",
  noRelation: "no name",
  // The dock.
  kindIn: "Kind in {dataset}",
  relationIn: "Relation in {dataset}",
  relationsIn: "Relations in {dataset}",
  relationTitle: "{from} · {relation} · {to}",
  nodeCount: { one: "{count} node", other: "{count} nodes" },
  linkCount: { one: "{count} link", other: "{count} links" },
  /** A relation inside a folded loop, in the dock's list: "interference, 66 links". */
  foldedRelation: { one: "{relation}, {count} link", other: "{relation}, {count} links" },
  liveNote: "Live data can't be corrected yet.",
  queryIt: "Query it",
  noLine: "This one can't be written as a query line yet.",
  close: "Close",
} as const satisfies Record<string, string | PluralMessage>;

/** The four relation meanings, in exactly these words everywhere (map, lens, sentences). */
export const MEANING_WORDS: Record<RelationCharacter, string> = {
  containment: "contains",
  dependency: "depends on",
  similarity: "is like",
  unknown: "links",
};
