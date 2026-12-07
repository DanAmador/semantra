import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { TOUR_GROUPING_ID_PREFIX } from "@/entities/query/model/groupingIds";
import type { NamedQuery, Producer } from "@/entities/query/model/namedQuery";
import type { QuerySequence } from "@/entities/query/model/querySequence";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";

/**
 * VERSIONED. The static demo autosaves sequences, narration included, to
 * localStorage and restores them on boot, so a returning visitor keeps whatever
 * tour they last saw. Changing the tour's blocks therefore means a NEW id here
 * and the old id appended to {@link LEGACY_DEMO_TOUR_SEQUENCE_IDS}: that is how
 * `upgradeStoredDemoTour` recognises a stale stored copy and replaces it.
 *
 * A new id also re-offers the tour to anyone who finished or skipped the old
 * one, because `completedTourIds` records ids.
 *
 * v2 (2026-09-27): the grow, grow, prune arc. v1 declared the same single query
 * on all six blocks, so scrubbing its tiles changed nothing.
 *
 * v3 (2026-10-07): the whole product, not just Wikidata. It opens on the
 * bundled Graphify sample (local, so it never waits on a network), walks
 * Groups, layouts, the Inspector and the Blueprint, then shows a live Wikidata
 * path, the list of queries (then a bottom query bar, deleted in ticket 073), the timeline, Share
 * and Datasets.
 *
 * v4 (2026-10-24): the docked layout. Beat 5 points at the Inspector Panel and beat 11 at the
 * Datasets Panel, so each opens its Panel first (`TOUR_ANCHOR_PANEL`). The copy is unchanged.
 *
 * v5 (2026-10-28, ticket 073): the query bar is gone. Beat 8 points at the toolbar's command palette
 * button and opens the Scene Queries Panel, where the visitor switches the path back on.
 */
export const DEMO_TOUR_SEQUENCE_ID = "seq-demo-tour-v5";

/** Every id a previous build shipped the tour under. Oldest first. */
export const LEGACY_DEMO_TOUR_SEQUENCE_IDS: readonly string[] = [
  "seq-demo-tour",
  "seq-demo-tour-v2",
  "seq-demo-tour-v3",
  "seq-demo-tour-v4",
];

/**
 * The bundled sample's dataset id. Content-derived (`importedDatasetId`), so it
 * is the same in every session and every build, and the tour's load query can
 * name it before the file is read. A test pins it against the asset: replacing
 * the sample file changes the id, and that test is what says so.
 */
export const TOUR_SAMPLE_SOURCE_ID = "imported-obsidian-library-linker-1wc50ok";

/**
 * The Wikidata source the tour's live beat asks. The static build's
 * client-side source by default; `installDemoTour` passes the Scene's own
 * Wikidata source when one is attached, which in the server build has an id
 * the server minted.
 */
export interface TourWikidataSource {
  sourceId: string;
  sourceName: string;
}

/** The connector the live beat's plans name. */
export const TOUR_LIVE_CONNECTOR_ID = "wikidata" as const;

export const DEMO_WIKIDATA_SOURCE: TourWikidataSource = {
  sourceId: "demo-wikidata",
  sourceName: "Wikidata",
};

/**
 * The starter pair. Deterministic, unlike `QuickStartSuggestions`' randomized
 * pool, because the tour's copy names what it is showing.
 *
 * Owner criteria: short but unexpected. 2 to 3 hops, and a connection the
 * evaluator would not have predicted.
 *
 * MUST BE ASK-VERIFIED BEFORE IT CHANGES. The previous pair (Cleopatra to Silk
 * Road) was label-checked but never reachability-checked, and it has no path at
 * 1 or 2 hops: beat 1 blew the 20s path budget, the canvas stayed empty, and
 * every later gate became unsatisfiable, so Skip was the only way out.
 *
 * The check must mirror `buildFrontierQuery` in `wikidataPathfinder.ts`, not
 * just `DEFAULT_PATH_PREDICATES`: the pathfinder also prunes `HUB_QIDS`. Frida
 * Kahlo to Cleopatra is 2-hop reachable ONLY through Q5 (human), which the
 * pathfinder filters out, so it answers true to a naive ASK and false to the
 * real one. `QuickStartSuggestions`' list was validated without that filter and
 * is therefore not a safe source of pairs on its own.
 *
 * Confucius to Leonardo da Vinci is 2 hops (3 nodes). The middle node is NOT
 * fixed: the frontiers meet at both "writer" (Q36180, P106 occupation on both
 * sides) and "The Atlas of Human Imagination" (Q141504059, P527 on both
 * sides), and which one BFS keeps depends on WDQS row order. That is why the
 * live beat's copy names only the endpoints. See the pin test in
 * `demoTour.test.ts` for the exact queries and the date they were run.
 */
export const TOUR_STARTER = {
  source: { qid: "Q4604", label: "Confucius" },
  target: { qid: "Q762", label: "Leonardo da Vinci" },
};

/**
 * The expansion the live beat adds. An `expand` operation ANCHORED ON A NODE
 * THE STARTER PATH ALREADY HAS, never a second path: a one-property SPARQL
 * lookup has no reachability risk and returns in well under a second, where
 * every extra path is another chance to blow the 20s budget.
 *
 * Verified live on 2026-09-27 (see the pin test for the exact query). Leonardo
 * has 48 notable works on Wikidata, so `limit: 8` keeps the beat readable.
 */
export const TOUR_EXPANSIONS = {
  leonardoWorks: {
    label: `${TOUR_STARTER.target.label}'s notable works`,
    anchor: { id: TOUR_STARTER.target.qid, label: TOUR_STARTER.target.label },
    property: { id: "P800", label: "notable work" },
    direction: "out" as const,
    limit: 8,
  },
};

/**
 * Every handle is the tour's own (`semantra:tour:`), never one the visitor's
 * own work could mint (`groupfolder`, `remotexdjgpn`), so the tour drives only
 * its own queries and `installDemoTour`'s skip-by-handle never adopts theirs.
 */
const SAMPLE_HANDLE = "semantra:tour:sample";
const GROUP_FOLDER_HANDLE = "semantra:tour:group-folder";
const GROUP_CLUSTERS_HANDLE = "semantra:tour:group-clusters";
const STARTER_HANDLE = "semantra:tour:starter-path";
const LEONARDO_WORKS_HANDLE = "semantra:tour:leonardo-works";

/**
 * A Wikidata query. See `demoTourQueries`.
 *
 * `labelsEnabled` is hardcoded `true`, not derived from `userQueryLabelsDefault`: the tour is
 * scripted content, not a live user fetch, and #150 reversed that default for `expand`. Using
 * the default here would turn the tour's expand beat back into unlabelled dots, the
 * "invisible results" finding #58 fixed in the middle of the tour.
 */
const wikidataQuery = (
  source: TourWikidataSource,
  slug: string,
  handle: string,
  label: string,
  operation: RemoteOperation,
): NamedQuery => {
  const producer: Producer = {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: TOUR_LIVE_CONNECTOR_ID,
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      operation,
    },
  };
  return {
    id: `remote:${source.sourceId}:${slug}`,
    handle,
    label,
    origin: "user",
    enabled: false,
    labelsEnabled: true,
    producer,
  };
};

/**
 * The sample's `load`, the same plan an import mints (`importGraph.ts`), under
 * the tour's own handle. Labels are left to the label budget: pinning 393 of
 * them would draw a white mass.
 */
const sampleQuery = (): NamedQuery => ({
  id: `remote:${TOUR_SAMPLE_SOURCE_ID}:tour-sample`,
  handle: SAMPLE_HANDLE,
  label: `Load ${GRAPHIFY_SAMPLE.name}`,
  origin: "user",
  enabled: false,
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "imported",
      sourceId: TOUR_SAMPLE_SOURCE_ID,
      sourceName: GRAPHIFY_SAMPLE.name,
      operation: { kind: "load" },
    },
  },
});

/** The id prefix of the tour's Grouping lines: `installDemoTour` finds a stored one by it. */
export { TOUR_GROUPING_ID_PREFIX };

/**
 * A frozen copy of a Group by (scene-chrome §7.4, CR8): it draws nothing (`arrange` and `outline`
 * false) and a beat that enables it applies it to the live Group by (`applyGroupingToLive`),
 * which is what arranges and outlines. So the tour never holds a second drawn line, and the
 * visitor's own Group by is the one the tour moves.
 */
const groupingQuery = (slug: string, handle: string, key: GroupingKey): NamedQuery => ({
  id: `${TOUR_GROUPING_ID_PREFIX}${slug}`,
  handle,
  // The query's own words (`group by folder`), as `setLiveGrouping` labels the live one.
  label: printGrouping({ keys: [key] }),
  origin: "user",
  enabled: false,
  producer: { kind: "grouping", keys: [key], arrange: false, outline: false },
});

/**
 * Shipped OFF. `installDemoTour` upserts these with `enabled: false`, so
 * installing the tour costs zero network and the player fetches beat by beat.
 *
 * Remote `producer.plan`s mirror the shape `pathProposal`/`planFor` build at
 * runtime (`entities/query/lib/remoteHost.ts`, `wikidataConnector/proposal.ts`):
 * a `RemoteProducer` wrapping a `RemoteQueryPlan` whose `operation` is a typed
 * `RemoteOperation`. Authoring them directly needs no live host, so the tour
 * installs without an attached source. The sample's data is read when its beat
 * plays (`ensureSequenceSources`).
 */
export const demoTourQueries = (wikidata: TourWikidataSource = DEMO_WIKIDATA_SOURCE): NamedQuery[] => [
  sampleQuery(),
  groupingQuery("folder", GROUP_FOLDER_HANDLE, { kind: "folder" }),
  groupingQuery("clusters", GROUP_CLUSTERS_HANDLE, { kind: "algorithm", algorithm: "louvain" }),
  wikidataQuery(
    wikidata,
    "tour-starter",
    STARTER_HANDLE,
    `${TOUR_STARTER.source.label} to ${TOUR_STARTER.target.label}`,
    {
      kind: "path",
      sources: [{ id: TOUR_STARTER.source.qid, label: TOUR_STARTER.source.label }],
      targets: [{ id: TOUR_STARTER.target.qid, label: TOUR_STARTER.target.label }],
    },
  ),
  wikidataQuery(wikidata, "tour-leonardo-works", LEONARDO_WORKS_HANDLE, TOUR_EXPANSIONS.leonardoWorks.label, {
    kind: "expand",
    anchor: TOUR_EXPANSIONS.leonardoWorks.anchor,
    property: TOUR_EXPANSIONS.leonardoWorks.property,
    direction: TOUR_EXPANSIONS.leonardoWorks.direction,
    limit: TOUR_EXPANSIONS.leonardoWorks.limit,
  }),
];

const BY_FOLDER = [SAMPLE_HANDLE, GROUP_FOLDER_HANDLE];
const BY_CLUSTERS = [SAMPLE_HANDLE, GROUP_CLUSTERS_HANDLE];
const LIVE = [STARTER_HANDLE, LEONARDO_WORKS_HANDLE];

/**
 * Eleven beats, one per thing the product does, on the scene each one needs:
 *
 *   beat 1   sample, by folder, Tree      what Semantra is: any graph, in 3D
 *   beat 2   same                         Groups and the Filters card
 *   beat 3   sample, by clusters          Grouping by what the links say
 *   beat 4   same, Radial                 layout presets
 *   beat 5   same                         the Inspector (gated: open it)
 *   beat 6   same                         the Blueprint
 *   beat 7   Wikidata path + works, Force live connectors, Load from source
 *   beat 8   sample, by clusters, Tree    every thing on screen is a query
 *   beat 9   same                         the timeline
 *   beat 10  same                         Share
 *   beat 11  same                         Datasets: bring your own
 *
 * Declarative: every block states the FULL set enabled at its position (and
 * its layout when it changes one), so a visitor can jump straight to beat 7
 * from the Timeline Panel and get beat 7's scene, not beat 7's delta applied to
 * whatever was there.
 *
 * Only beat 1 (`block-settled`) and beat 5 (`node-inspected`) gate Next. Each
 * gate is satisfiable by what its own block shows: beat 1 by its load landing,
 * beat 5 by any of 393 nodes. Every other beat invites, never blocks: a stuck
 * Next on a marketing tour loses the visitor.
 *
 * Layouts: Tree arranges by the live Group by, so it only ever comes on with a beat that
 * applies one to it (`applyBlockView` runs after the grow loop for this). The live beat
 * switches to Force, because a Tree over a 12-node path with no Group by arranging it would
 * mint one.
 *
 * Beats 8 on leave the Wikidata path OFF, on purpose. Shown together, the
 * clustering pulls its nodes in among the codebase's and the labels pile up.
 * Off, it is still listed in Scene Queries, which beat 8 sends the visitor to: a
 * query to switch back on. The visitor inherits the codebase Scene with every
 * tour query listed. No teardown.
 */
export const demoTourSequence = (): QuerySequence => ({
  id: DEMO_TOUR_SEQUENCE_ID,
  title: "A tour of Semantra",
  blocks: [
    {
      id: "tour-v3-b1",
      enables: BY_FOLDER,
      view: { dimensionality: 3, layout: "tree" },
      anchor: "canvas",
      gate: "block-settled",
      narration: {
        title: "Any graph, in 3D",
        body: "This is a real codebase, a plugin for Obsidian: its files, functions and notes, read from the one graph.json that Graphify wrote for it. Every dot is a thing and every line is a link. Drag to turn it, scroll to zoom.",
      },
    },
    {
      id: "tour-v3-b2",
      enables: BY_FOLDER,
      anchor: "filters",
      narration: {
        title: "Groups you can see",
        body: "It opened grouped by folder, and each outlined territory is one folder. Hover a territory to see what is inside. Open this card to list every kind of node and link and every Group, and hide any of them.",
      },
    },
    {
      id: "tour-v3-b3",
      enables: BY_CLUSTERS,
      anchor: "group-control",
      narration: {
        title: "Let the links decide",
        body: "Now the same graph is grouped by clusters found from its links alone. Code that works together sits together, whatever folder it lives in. Open this menu to group by anything else: a field, a relation, a number.",
      },
    },
    {
      id: "tour-v3-b4",
      enables: BY_CLUSTERS,
      view: { layout: "radial" },
      anchor: "layout-presets",
      narration: {
        title: "Pick a layout",
        body: "Force, Tree, Cluster and Radial each lay the same graph out a different way. This step switched to Radial. Pick another and watch it rearrange, Groups and all.",
      },
    },
    {
      id: "tour-v3-b5",
      enables: BY_CLUSTERS,
      anchor: "inspector-panel",
      gate: "node-inspected",
      narration: {
        title: "Look closer",
        body: "Right click any dot and choose Explore, or click it and press I. On a phone, long press it. The Inspector lists its links, its properties and where it came from.",
      },
    },
    {
      id: "tour-v3-b6",
      enables: BY_CLUSTERS,
      anchor: "blueprint-toggle",
      narration: {
        title: "Its shape at a glance",
        body: "Press B for the Blueprint: each kind of thing is a circle and each kind of link is an arrow. It shows how Semantra read the file, and you can correct the reading if it got something wrong.",
      },
    },
    {
      id: "tour-v3-b7",
      enables: LIVE,
      view: { layout: "force" },
      anchor: "canvas",
      narration: {
        title: "Live data, too",
        body: `Connectors fetch as you ask. This path from ${TOUR_STARTER.source.label} to ${TOUR_STARTER.target.label}, and ${TOUR_EXPANSIONS.leonardoWorks.label}, came from Wikidata just now. Right click any node and choose Load from source to keep pulling the thread.`,
      },
    },
    {
      id: "tour-v3-b8",
      enables: BY_CLUSTERS,
      view: { layout: "tree" },
      anchor: "command-palette",
      narration: {
        title: "Everything here is a query",
        // The anchor is the toolbar's command palette button (ticket 073: the query bar is gone). The
        // list with every query's on and off switch is the Scene Queries Panel, which the beat opens
        // (`TOUR_ANCHOR_PANEL`). The keys read as the Panel's empty state prints them.
        body: "The codebase, its Groups and the Wikidata path are each a query, listed in Scene Queries. This step switched the path off: switch it back on there. Or press this button, or ⌘K / Ctrl+K, and type your own: find, path, group by, highlight.",
      },
    },
    {
      id: "tour-v3-b9",
      enables: BY_CLUSTERS,
      anchor: "filmstrip",
      narration: {
        title: "Steps you can replay",
        body: "Each tile is a saved state of the Scene, and this tour is made of them. Capture your own from the View menu, then click through them like slides, forwards or back.",
      },
    },
    {
      id: "tour-v3-b10",
      enables: BY_CLUSTERS,
      anchor: "share",
      narration: {
        title: "Send it to anyone",
        // Phones fold Share into the View menu, and the beat plays centred there.
        body: "Share makes a public link to a copy of this Scene. Whoever opens it gets the same graph, ready to explore, without an account. On a phone, Share is in the View menu.",
      },
    },
    {
      id: "tour-v3-b11",
      enables: BY_CLUSTERS,
      anchor: "datasets-panel",
      // DELIBERATELY UNGATED, like every last beat: Finish is available at once.
      narration: {
        title: "Now bring your own",
        body: "Drop a graph JSON anywhere on the Scene, or open Datasets for every Connector. Everything from the tour stays in the list, so this Scene is yours to keep.",
      },
    },
  ],
});
