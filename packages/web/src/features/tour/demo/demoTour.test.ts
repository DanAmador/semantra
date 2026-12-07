import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DEMO_TOUR_SEQUENCE_ID,
  DEMO_WIKIDATA_SOURCE,
  demoTourQueries,
  demoTourSequence,
  LEGACY_DEMO_TOUR_SEQUENCE_IDS,
  TOUR_EXPANSIONS,
  TOUR_GROUPING_ID_PREFIX,
  TOUR_SAMPLE_SOURCE_ID,
  TOUR_STARTER,
} from "./demoTour";

import { importedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { isFrozenCopy } from "@/entities/query/model/liveGrouping";
import { normalizeHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import type { TourAnchorKey, TourGateKey } from "@/entities/query/model/querySequence";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";

const difference = (a: readonly string[], b: readonly string[]): string[] =>
  a.filter((handle) => !b.includes(handle));

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  difference(a, b).length === 0 && difference(b, a).length === 0;

const queryFor = (handle: string): NamedQuery => demoTourQueries().find((q) => q.handle === handle)!;

const isGrouping = (handle: string): boolean => queryFor(handle).producer.kind === "grouping";

const isWikidata = (query: NamedQuery): boolean =>
  query.producer.kind === "remote" && query.producer.plan.connectorId === "wikidata";

const isSample = (handle: string): boolean => {
  const producer = queryFor(handle).producer;
  return producer.kind === "remote" && producer.plan.sourceId === TOUR_SAMPLE_SOURCE_ID;
};

// Hardcoded independently of `demoTour.ts`'s own literal typing: if the union widens later, a
// stale string in demoTour.ts would still compile (TS narrows against the WIDENED union), so
// only a runtime check pinned to today's known-valid set catches a typo that slips through.
const VALID_ANCHORS: TourAnchorKey[] = [
  "canvas",
  "command-palette",
  "scene-queries-panel",
  "filmstrip",
  "filters",
  "group-control",
  "layout-presets",
  "blueprint-toggle",
  "datasets",
  "share",
  "inspector-panel",
  "datasets-panel",
];
const VALID_GATES: TourGateKey[] = [
  "block-settled",
  "edge-hovered",
  "material-added",
  "query-toggled",
  "palette-opened",
  "node-inspected",
];

describe("demoTour", () => {
  it("every block carries narration, because every block is a beat", () => {
    const seq = demoTourSequence();
    expect(seq.blocks.length).toBe(11);
    expect(seq.blocks.every((b) => b.narration !== undefined)).toBe(true);
  });

  it("opens on the bundled sample, so the first thing a visitor sees never waits on a network", () => {
    const [first] = demoTourSequence().blocks;
    expect(first!.enables.some(isSample)).toBe(true);
    expect(first!.enables.map(queryFor).some(isWikidata)).toBe(false);
  });

  it("is declarative: a block that shows the sample names its load, never relying on an earlier one", () => {
    for (const block of demoTourSequence().blocks) {
      if (block.enables.some(isGrouping)) expect(block.enables.some(isSample)).toBe(true);
    }
  });

  // A Grouping line holds both switches only while it is the most recently enabled one, and a
  // block that turned on two would leave which one arranges to the order of the grow loop.
  it("never declares two Grouping lines at once", () => {
    for (const block of demoTourSequence().blocks) {
      expect(block.enables.filter(isGrouping).length).toBeLessThanOrEqual(1);
    }
  });

  // Entering Tree with no arranging Grouping mints one (`ensureTreeArrangeGrouping`): a query
  // the block never declared, left in the visitor's Scene.
  it("only switches to Tree on a block that turns a Grouping line on", () => {
    for (const block of demoTourSequence().blocks) {
      if (block.view?.layout === "tree") expect(block.enables.some(isGrouping)).toBe(true);
    }
  });

  // Tree stays on until a block switches it off, so a block without a Grouping must not
  // inherit it either.
  it("leaves Tree before any block that shows no Grouping", () => {
    let layout: string | undefined;
    for (const block of demoTourSequence().blocks) {
      layout = block.view?.layout ?? layout;
      if (!block.enables.some(isGrouping)) expect(layout).not.toBe("tree");
    }
  });

  it("uses every shipped query somewhere", () => {
    const handles = demoTourQueries().map((q) => q.handle);
    const used = new Set(demoTourSequence().blocks.flatMap((b) => b.enables));
    expect(sameSet([...used], handles)).toBe(true);
  });

  // Together, the clustering pulls the Wikidata nodes in among the codebase's and the labels
  // pile up. The live beat shows the path on its own.
  it("never shows the codebase and the Wikidata path in one beat", () => {
    for (const block of demoTourSequence().blocks) {
      const live = block.enables.map(queryFor).some(isWikidata);
      expect(live && block.enables.some(isSample)).toBe(false);
    }
  });

  // Beat 8 points at the command palette's button and says the path was switched off: it must be a
  // beat after the live one, with the path off, so there is something to switch back on.
  it("says the path was switched off on the beat that switched it off", () => {
    const blocks = demoTourSequence().blocks;
    const liveIndex = blocks.findIndex((b) => b.enables.map(queryFor).some(isWikidata));
    const next = blocks[liveIndex + 1]!;
    expect(next.enables.map(queryFor).some(isWikidata)).toBe(false);
    expect(next.anchor).toBe("command-palette");
    expect(next.narration?.body).toMatch(/switched the path off/);
  });

  // Ticket 073: the query bar and its "N of M" list are gone. Beat 8's anchor is the toolbar's command
  // palette button; the list it sends the visitor to is the Scene Queries Panel, open by default. It
  // invites, never blocks: no gate, so Next is never stuck on a marketing tour.
  it("sends beat 8 to Scene Queries to switch the path back on, and to the palette's button to type one", () => {
    const beat = demoTourSequence().blocks.find((b) => b.anchor === "command-palette")!;
    expect(beat.narration?.body).toContain("Scene Queries");
    // The palette's keys as the Scene Queries Panel's empty state prints them (`shortcutKeysOf`).
    expect(beat.narration?.body).toContain("⌘K / Ctrl+K");
    expect(beat.narration?.body).toContain("this button");
    expect(beat.narration?.body).not.toMatch(/Open the list here/);
    expect(beat.gate).toBeUndefined();
  });

  // The visitor inherits the codebase Scene.
  it("ends on the codebase, grouped", () => {
    const blocks = demoTourSequence().blocks;
    const last = blocks[blocks.length - 1]!;
    expect(last.enables.some(isSample)).toBe(true);
    expect(last.enables.some(isGrouping)).toBe(true);
  });

  // "Copy per step must match what that block shows."
  it("names the Wikidata queries in the copy of the beat that first shows them", () => {
    const live = demoTourSequence().blocks.find((b) => b.enables.map(queryFor).some(isWikidata))!;
    expect(live.narration?.body).toContain(TOUR_STARTER.source.label);
    expect(live.narration?.body).toContain(TOUR_STARTER.target.label);
    expect(live.narration?.body).toContain(TOUR_EXPANSIONS.leonardoWorks.label);
  });

  it("says Radial on the beat that switches to Radial", () => {
    const radial = demoTourSequence().blocks.find((b) => b.view?.layout === "radial")!;
    expect(radial.narration?.body).toContain("Radial");
  });

  // A stuck Next loses a visitor. Only two beats gate, each on something its own block shows.
  it("gates only the first load and the Inspector, and never the last beat", () => {
    const blocks = demoTourSequence().blocks;
    const gated = blocks.filter((b) => b.gate !== undefined);
    expect(gated.map((b) => b.gate)).toEqual(["block-settled", "node-inspected"]);
    expect(blocks[0]!.gate).toBe("block-settled");
    // Something to inspect: the sample's 393 nodes.
    const inspect = blocks.find((b) => b.gate === "node-inspected")!;
    expect(inspect.enables.some(isSample)).toBe(true);
    expect(blocks[blocks.length - 1]!.gate).toBeUndefined();
  });

  // One beat per thing the product does: the tour points at each piece of chrome once.
  it("points at each piece of chrome it teaches", () => {
    const anchors = demoTourSequence().blocks.map((b) => b.anchor);
    for (const anchor of [
      "filters",
      "group-control",
      "layout-presets",
      "blueprint-toggle",
      "command-palette",
      "filmstrip",
      "share",
      "inspector-panel",
      "datasets-panel",
    ] as const) {
      expect(anchors.filter((a) => a === anchor)).toHaveLength(1);
    }
  });

  // Review M1: named results depend on Wikidata edits and are unlabelled dots on
  // the canvas. Copy names QUERIES (their labels), never individual results.
  it("never names individual Wikidata results in the copy", () => {
    const results = ["Mona Lisa", "Last Supper", "Vitruvian", "writer", "Atlas of Human Imagination"];
    for (const block of demoTourSequence().blocks) {
      for (const name of results) expect(block.narration?.body).not.toContain(name);
    }
  });

  // Review M2: engine jargon in visitor copy.
  it("uses no engine jargon in the copy", () => {
    for (const block of demoTourSequence().blocks) {
      expect(block.narration?.body).not.toMatch(/refetch|materiali[sz]e|reconcile|payload|louvain|sparql/i);
    }
  });

  // Spec R20: beats about a Panel point at that Panel, whose open is the runner's job.
  it("points beat 5 at the Inspector Panel and beat 11 at the Datasets Panel", () => {
    const blocks = demoTourSequence().blocks;
    expect(blocks[4]!.anchor).toBe("inspector-panel");
    expect(blocks[10]!.anchor).toBe("datasets-panel");
  });

  // Ticket 073 changed beat 8's copy (the query bar is gone), so a stored v4 copy must upgrade.
  it("ships as v5, with v3 and v4 among the ids a stored copy upgrades from", () => {
    expect(DEMO_TOUR_SEQUENCE_ID).toBe("seq-demo-tour-v5");
    expect(LEGACY_DEMO_TOUR_SEQUENCE_IDS).toEqual(expect.arrayContaining(["seq-demo-tour-v3", "seq-demo-tour-v4"]));
  });

  // I1: the stored-tour upgrade relies on the id changing whenever the blocks do.
  it("ships under a versioned id that is not one of the legacy ids", () => {
    expect(LEGACY_DEMO_TOUR_SEQUENCE_IDS).not.toContain(DEMO_TOUR_SEQUENCE_ID);
    expect(LEGACY_DEMO_TOUR_SEQUENCE_IDS).toContain("seq-demo-tour-v2");
    expect(demoTourSequence().id).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  // `capturableHandles` and `blockDrift` compare NORMALIZED handles against a
  // block's raw `enables`. A handle that normalization would change reads as
  // permanent drift (a phantom "unsaved change" pip) on every tour tile.
  it("ships handles that are already in normalized form", () => {
    for (const q of demoTourQueries()) expect(normalizeHandle(q.handle)).toBe(q.handle);
  });

  // The visitor's own import mints `groupfolder` and a `remote…` handle. Sharing one would let
  // the tour switch the visitor's work off, and `installDemoTour` skip installing its own.
  it("ships every query under the tour's own handle namespace", () => {
    for (const q of demoTourQueries()) expect(q.handle.startsWith("semantra:tour:")).toBe(true);
  });

  // #58 (audit F02, "invisible results"): a user query that brings nodes into the scene names
  // them. #150 later reversed the default for `expand`, but the tour is scripted content, not
  // a live user fetch: `wikidataQuery` sets `labelsEnabled: true` directly rather than
  // deferring to `userQueryLabelsDefault`, so its expand beat never goes back to unlabelled
  // dots. The sample is left to the label budget: pinning 393 labels draws a white mass.
  it("mints every Wikidata query labelled, so its nodes are readable", () => {
    const wikidata = demoTourQueries().filter(isWikidata);
    expect(wikidata.length).toBeGreaterThan(0);
    for (const query of wikidata) expect(query.labelsEnabled).toBe(true);
  });

  it("ships every query switched off, so installing costs zero network", () => {
    expect(demoTourQueries().every((q) => q.enabled === false)).toBe(true);
  });

  it("every declared handle exists in the shipped query set", () => {
    const handles = new Set(demoTourQueries().map((q) => q.handle));
    for (const block of demoTourSequence().blocks) {
      for (const handle of block.enables) expect(handles.has(handle)).toBe(true);
    }
  });

  it("labels its Grouping lines in the query grammar's own words", () => {
    const labels = demoTourQueries()
      .filter((q) => q.producer.kind === "grouping")
      .map((q) => q.label);
    expect(labels).toEqual(["group by folder", "group by communities"]);
    // Only the label a person reads changes: the line still names the stored key.
    const clusters = demoTourQueries().find((q) => q.producer.kind === "grouping" && q.label === "group by communities");
    expect(clusters?.producer).toMatchObject({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
  });

  // The lines are frozen copies (scene-chrome §7.4): a beat applies one to the live Group by, so
  // a line that also arranged or outlined would be a second drawn Group by.
  it("ships its Grouping lines as frozen copies that draw nothing", () => {
    const lines = demoTourQueries().filter((q) => q.producer.kind === "grouping");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.producer).toMatchObject({ arrange: false, outline: false });
      expect(isFrozenCopy(line)).toBe(true);
      expect(line.id.startsWith(TOUR_GROUPING_ID_PREFIX)).toBe(true);
    }
  });

  it("uses no em dashes in visitor-facing copy", () => {
    for (const block of demoTourSequence().blocks) {
      expect(block.narration?.title).not.toContain("—");
      expect(block.narration?.body).not.toContain("—");
    }
  });

  it("uses only anchor and gate values that are valid union members", () => {
    for (const block of demoTourSequence().blocks) {
      if (block.anchor !== undefined) expect(VALID_ANCHORS).toContain(block.anchor);
      if (block.gate !== undefined) expect(VALID_GATES).toContain(block.gate);
    }
  });

  // The load query names the sample by its dataset id before the file is read, and that id is
  // content-derived. A new sample asset reads under a new id: this is what says so.
  it("pins the sample's dataset id to the bundled asset", () => {
    const asset = new URL(`../../../../public/${GRAPHIFY_SAMPLE.assetPath}`, import.meta.url);
    const text = readFileSync(asset, "utf8");
    expect(importedDatasetId(GRAPHIFY_SAMPLE.fileName, text)).toBe(TOUR_SAMPLE_SOURCE_ID);
  });

  it("reads the sample the way an import does: the imported connector's load, under the sample's name", () => {
    const sample = demoTourQueries().find((q) => isSample(q.handle))!;
    expect(sample.producer).toMatchObject({
      kind: "remote",
      plan: {
        connectorId: "imported",
        sourceName: GRAPHIFY_SAMPLE.name,
        operation: { kind: "load" },
      },
    });
  });

  // Labels verified against the live Wikidata API on 2026-08-09:
  // https://www.wikidata.org/w/api.php?action=wbgetentities&ids=Q4604|Q762&props=labels&languages=en&format=json
  // -> Q4604 = "Confucius", Q762 = "Leonardo da Vinci".
  //
  // REACHABILITY ALSO VERIFIED on 2026-08-09, which is the part that was missing
  // before. A label-only check is not enough: the previous pair (Q635 Cleopatra
  // to Q36288 Silk Road) had correct labels and NO path at 1 or 2 hops, so beat
  // 1 blew the 20s budget on an empty canvas and every later gate died with it.
  //
  // The ASK below mirrors `buildFrontierQuery` in `wikidataPathfinder.ts`, not
  // just `DEFAULT_PATH_PREDICATES`, because the pathfinder ALSO prunes
  // `HUB_QIDS`. Run against https://query.wikidata.org/sparql, it returned
  // {"boolean": true} in ~1s, meeting at Q36180 "writer" via P106 on both sides:
  //
  //   ASK {
  //     VALUES ?p { wdt:P31 wdt:P279 ... wdt:P155 wdt:P156 }   # DEFAULT_PATH_PREDICATES
  //     VALUES ?q { wdt:P31 wdt:P279 ... wdt:P155 wdt:P156 }
  //     { wd:Q4604 ?p ?mid } UNION { ?mid ?p wd:Q4604 }
  //     { wd:Q762  ?q ?mid } UNION { ?mid ?q wd:Q762  }
  //     FILTER(STRSTARTS(STR(?mid), "http://www.wikidata.org/entity/Q"))
  //     FILTER(?mid NOT IN (wd:Q5, wd:Q6581097, wd:Q6581072, wd:Q4167410,
  //                         wd:Q4167836, wd:Q13442814, wd:Q11424,
  //                         wd:Q5398426, wd:Q482994))          # HUB_QIDS
  //   }
  //
  // Dropping the HUB_QIDS filter makes this check LIE: Frida Kahlo to Cleopatra
  // answers true only through Q5 (human), which the pathfinder throws away, so
  // it is false in practice. `QuickStartSuggestions`' "verified" list was built
  // without that filter and cannot be trusted for this on its own.
  //
  // Guards against the QID and label drifting apart. The narration copy in
  // `demoTourSequence` interpolates only `TOUR_STARTER.*.label`, but the actual
  // Wikidata query that builds the graph runs on `TOUR_STARTER.*.qid`. A wrong QID
  // paired with a correct-looking label passes every visual check (the copy still
  // reads "Confucius to Leonardo da Vinci") while the live query silently returns
  // an unrelated pair of entities (previously Q1348 = Kolkata, Q34366 = Tasmania).
  // This test is offline by design: it pins the pairing without hitting the network.
  it("pins the starter pair's QIDs to their known-correct, ASK-verified labels", () => {
    expect(TOUR_STARTER).toEqual({
      source: { qid: "Q4604", label: "Confucius" },
      target: { qid: "Q762", label: "Leonardo da Vinci" },
    });
  });

  // RE-VERIFIED LIVE on 2026-09-27 (headless Chrome, from the page, because the
  // sandbox cannot reach wikidata.org directly):
  //
  // Labels, via wbgetentities (ids=Q4604|Q762|Q36180|P106|P800|P737):
  //   Q4604 = "Confucius", Q762 = "Leonardo da Vinci", Q36180 = "writer",
  //   P106 = "occupation", P800 = "notable work", P737 = "influenced by".
  //
  // Starter reachability: `buildFrontierQuery` run verbatim for [Q4604] and for
  // [Q762] (DEFAULT_PATH_PREDICATES, HUB_QIDS pruned, per-node LIMIT 1600).
  // Confucius returned 34 rows, Leonardo 904, and the two frontiers meet at
  //   Q36180 "writer"                          (P106 out on both sides), and
  //   Q141504059 "The Atlas of Human Imagination" (P527 in on both sides),
  // so the path is 2 hops (3 nodes) either way. Both queries took under 0.3s.
  //
  // Expansions, via `compileWikidataExpand`'s exact SPARQL shape:
  //   Q762 P800 out: 48 notable works exist; LIMIT 8 returned Mona Lisa (Q12418),
  //     The Last Supper (Q128910), Annunciation (Q154326), Leonardo's aerial
  //     screw (Q212042), Vitruvian Man (Q215486), Virgin of the Rocks (Q269342),
  //     Lady with an Ermine (Q474338), The Virgin and Child with Saint Anne
  //     (Q563727). 350ms.
  //   Q4604 P737 in (v2 only, v3 dropped it): exactly 6 people, within LIMIT 10: Gottfried Wilhelm
  //     Leibniz (Q9047), Voltaire (Q9068), François Quesnay (Q13575), Mencius
  //     (Q188903), Han Terra (Q13365774), Cheng Duanli (Q18109767). 353ms.
  //     The copy names the query, never these results (see the test below).
  it("pins the expansions' anchors and properties to their verified labels", () => {
    expect(TOUR_EXPANSIONS.leonardoWorks).toMatchObject({
      anchor: { id: "Q762", label: "Leonardo da Vinci" },
      property: { id: "P800", label: "notable work" },
      direction: "out",
      limit: 8,
    });
  });

  it("anchors every expansion on an endpoint of the starter path", () => {
    const endpoints = [TOUR_STARTER.source.qid, TOUR_STARTER.target.qid];
    for (const expansion of Object.values(TOUR_EXPANSIONS)) {
      expect(endpoints).toContain(expansion.anchor.id);
    }
  });

  it('reads every Wikidata query from the demo source named "Wikidata" by default, under its unchanged id (#88)', () => {
    const wikidata = demoTourQueries().filter(isWikidata);
    for (const query of wikidata) {
      if (query.producer.kind !== "remote") continue;
      expect(query.producer.plan).toMatchObject(DEMO_WIKIDATA_SOURCE);
      expect(query.id.startsWith("remote:demo-wikidata:")).toBe(true);
    }
  });

  // The server build attaches Wikidata under an id the server minted.
  it("asks the Wikidata source it is given, and only the Wikidata queries change", () => {
    const given = { sourceId: "3f2c-server-minted", sourceName: "Wikidata (team)" };
    const queries = demoTourQueries(given);
    for (const query of queries) {
      if (query.producer.kind !== "remote") continue;
      if (isWikidata(query)) {
        expect(query.producer.plan).toMatchObject(given);
        expect(query.id.startsWith(`remote:${given.sourceId}:`)).toBe(true);
      } else {
        expect(query.producer.plan.sourceId).toBe(TOUR_SAMPLE_SOURCE_ID);
      }
    }
    expect(queries.map((q) => q.handle)).toEqual(demoTourQueries().map((q) => q.handle));
  });
});
