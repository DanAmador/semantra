import { beforeEach, describe, expect, it } from "vitest";

import {
  DEMO_TOUR_SEQUENCE_ID,
  demoTourQueries,
  demoTourSequence,
  LEGACY_DEMO_TOUR_SEQUENCE_IDS,
} from "./demoTour";
import { installDemoTour, upgradeStoredDemoTour } from "./installDemoTour";

import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryBlock, QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

const STARTER_HANDLE = "semantra:tour:starter-path";

/**
 * The tour exactly as v1 shipped it (HEAD before 2026-09-27), which is what a
 * returning visitor's autosave restores: six narrated blocks that all declare
 * the same single query, under the old id.
 */
const legacyStoredTour = (
  extraBlocks: { after: string | null; block: QueryBlock }[] = [],
): QuerySequence => {
  const blocks: QueryBlock[] = [];
  const addAfter = (anchor: string | null) =>
    extraBlocks.filter((e) => e.after === anchor).forEach((e) => blocks.push(e.block));
  addAfter(null);
  for (let i = 1; i <= 6; i++) {
    blocks.push({
      id: `tour-b${i}`,
      enables: [STARTER_HANDLE],
      narration: { title: `Old beat ${i}`, body: "v1 copy" },
    });
    addAfter(`tour-b${i}`);
  }
  return { id: LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]!, title: "How Semantra works", blocks };
};

/** v1 shipped only the starter query; the visitor ran it, so it is on. */
const legacyStoredQueries = (): NamedQuery[] => [
  { ...demoTourQueries().find((q) => q.handle === STARTER_HANDLE)!, enabled: true },
];

/** The visitor's own query: a Wikidata lookup of theirs. */
const myQuery = (): NamedQuery => ({
  id: "mine",
  handle: "mine",
  label: "My own query",
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "demo-wikidata",
      sourceName: "Wikidata",
      operation: { kind: "lookup", entity: { id: "Q7186", label: "Marie Curie" }, depth: 1, direction: "both", limit: 50 },
    },
  },
});

const mySequence: QuerySequence = {
  id: "seq-mine",
  title: "My own timeline",
  blocks: [{ id: "blk-mine", enables: ["mine"], label: "Mine" }],
};

const tourBlocksOf = (sequence: QuerySequence | undefined) =>
  (sequence?.blocks ?? []).filter((b) => b.narration !== undefined);

describe("a stored tour's Grouping lines become frozen copies (scene-chrome F16)", () => {
  const FOLDER_HANDLE = "semantra:tour:group-folder";
  /** The line as an older build stored it: a drawn Grouping line holding both switches. */
  const drawnTourLine = (over: Partial<NamedQuery> = {}): NamedQuery => {
    const line = demoTourQueries().find((q) => q.handle === FOLDER_HANDLE)!;
    if (line.producer.kind !== "grouping") throw new Error("not a Grouping");
    return { ...line, ...over, producer: { ...line.producer, arrange: true, outline: true } } as NamedQuery;
  };
  const stored = (handle: string) => useNamedQueryStore.getState().byHandle(handle)!;

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
  });

  it("clears Arrange and Outline on an existing tour Grouping line, keeping its on or off state", () => {
    useNamedQueryStore.getState().upsert(drawnTourLine({ enabled: true }));
    installDemoTour();
    expect(stored(FOLDER_HANDLE).producer).toMatchObject({ kind: "grouping", arrange: false, outline: false });
    expect(stored(FOLDER_HANDLE).enabled).toBe(true);
  });

  it("leaves a line the visitor made alone, even one that arranges", () => {
    useNamedQueryStore.getState().upsert({
      id: "grouping:mine",
      handle: "groupmine",
      label: "group by folder",
      origin: "user",
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
    });
    installDemoTour();
    expect(stored("groupmine").producer).toMatchObject({ arrange: true, outline: true });
  });

  it("writes nothing for a tour line that already draws nothing", () => {
    installDemoTour();
    const before = useNamedQueryStore.getState().queries;
    installDemoTour();
    expect(useNamedQueryStore.getState().queries).toBe(before);
  });

  it("upgrades the lines a stale stored tour left behind", () => {
    useNamedQueryStore.getState().upsert(drawnTourLine());
    useSequenceStore.getState().setSequences([legacyStoredTour()]);
    upgradeStoredDemoTour();
    expect(stored(FOLDER_HANDLE).producer).toMatchObject({ arrange: false, outline: false });
  });
});

describe("installDemoTour", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
  });

  it("adds the tour's queries switched OFF so nothing runs on install", () => {
    installDemoTour();
    const queries = useNamedQueryStore.getState().queries;
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.every((q) => q.enabled === false)).toBe(true);
    // ...and the Wikidata ones with labels on (#58), so switching one on shows named nodes.
    const wikidata = queries.filter(
      (q) => q.producer.kind === "remote" && q.producer.plan.connectorId === "wikidata",
    );
    expect(wikidata.length).toBeGreaterThan(0);
    expect(wikidata.every((q) => q.labelsEnabled === true)).toBe(true);
  });

  it("appends the sequence and makes it active", () => {
    installDemoTour();
    const { sequences, activeSequenceId } = useSequenceStore.getState();
    expect(sequences.some((s) => s.id === DEMO_TOUR_SEQUENCE_ID)).toBe(true);
    expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  it("is idempotent: installing twice does not duplicate anything", () => {
    installDemoTour();
    const firstCount = useNamedQueryStore.getState().queries.length;
    installDemoTour();
    expect(useNamedQueryStore.getState().queries).toHaveLength(firstCount);
    expect(
      useSequenceStore.getState().sequences.filter((s) => s.id === DEMO_TOUR_SEQUENCE_ID),
    ).toHaveLength(1);
  });

  it("NEVER clears the visitor's existing work", () => {
    // This is blocker 2. The old path called hydrateWorkspace, which clears.
    useNamedQueryStore.getState().upsert(myQuery());
    installDemoTour();
    expect(useNamedQueryStore.getState().byHandle("mine")).toBeDefined();
  });

  it("does not clobber a pre-existing sequence the visitor already had", () => {
    // A second half of the "never clears" guarantee: sequences, not just queries.
    // A test that would still pass if the installer called `clear()` pins nothing.
    useSequenceStore.getState().setSequences([
      { id: "seq-mine", title: "My own sequence", blocks: [] },
    ]);

    installDemoTour();

    const { sequences, activeSequenceId } = useSequenceStore.getState();
    expect(sequences.some((s) => s.id === "seq-mine")).toBe(true);
    expect(sequences.some((s) => s.id === DEMO_TOUR_SEQUENCE_ID)).toBe(true);
    expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  // Fix round 2. The FIRST install used `setSequences`, which wiped the
  // runtime counts and failures of every timeline the visitor already had.
  it("a first install keeps the counts and failures on the visitor's own timelines", () => {
    useSequenceStore.getState().setSequences([mySequence], "seq-mine");
    useSequenceStore.getState().setCurrentBlockIndex(0);
    useSequenceStore.getState().setBlockStats("blk-mine", { nodes: 7, edges: 6, kinds: [] });
    useSequenceStore.getState().setBlockFailures("blk-mine", ["mine"]);

    installDemoTour();

    const state = useSequenceStore.getState();
    expect(state.sequences.map((s) => s.id)).toEqual(["seq-mine", DEMO_TOUR_SEQUENCE_ID]);
    expect(state.sequences[0]).toBe(mySequence);
    expect(state.statsByBlockId["blk-mine"]).toEqual({ nodes: 7, edges: 6, kinds: [] });
    expect(state.failedHandlesByBlockId["blk-mine"]).toEqual(["mine"]);
    expect(state.activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  it("a redundant install does not reset currentBlockIndex or wipe statsByBlockId", () => {
    installDemoTour();

    // Simulate the visitor being partway through the tour, through the
    // store's own actions, exactly as the runner would.
    useSequenceStore.getState().setCurrentBlockIndex(2);
    useSequenceStore.getState().setBlockStats("tour-b1", { nodes: 3, edges: 2, kinds: [] });

    installDemoTour();

    const { currentBlockIndex, statsByBlockId, activeSequenceId } = useSequenceStore.getState();
    expect(currentBlockIndex).toBe(2);
    expect(statsByBlockId["tour-b1"]).toEqual({ nodes: 3, edges: 2, kinds: [] });
    expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
  });

  it("re-activates the tour on a redundant install without disturbing other sequences' position or stats", () => {
    installDemoTour();
    useSequenceStore.getState().setBlockStats("tour-b1", { nodes: 5, edges: 4, kinds: [] });

    // Visitor navigates away to a different sequence and moves around in it.
    useSequenceStore.getState().setSequences(
      [
        ...useSequenceStore.getState().sequences,
        { id: "seq-mine", title: "My own sequence", blocks: [{ id: "mine-b1", enables: [] }] },
      ],
      "seq-mine",
    );
    useSequenceStore.getState().setCurrentBlockIndex(0);
    useSequenceStore.getState().setBlockStats("mine-b1", { nodes: 1, edges: 0, kinds: [] });

    installDemoTour();

    const { activeSequenceId, currentBlockIndex, statsByBlockId } = useSequenceStore.getState();
    expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    // `setActiveSequenceId` resets position (the runner repositions from
    // there), but must not touch stats the tour does not own.
    expect(currentBlockIndex).toBe(null);
    expect(statsByBlockId["mine-b1"]).toEqual({ nodes: 1, edges: 0, kinds: [] });
  });

  // Review I1. The owner's own browser holds v1 in its autosave: six blocks of
  // the same query, restored on every boot. Installing used to keep a stored
  // tour as-is, which reproduced the original complaint exactly.
  describe("a stale stored tour from an older build", () => {
    it("is replaced in place by the current tour on install, beside the visitor's own timeline", () => {
      useNamedQueryStore.getState().setAll(legacyStoredQueries());
      useSequenceStore.getState().setSequences([mySequence, legacyStoredTour()], "seq-mine");

      installDemoTour();

      const { sequences, activeSequenceId } = useSequenceStore.getState();
      expect(sequences.map((s) => s.id)).toEqual(["seq-mine", DEMO_TOUR_SEQUENCE_ID]);
      // The visitor's timeline is the very same object: not copied, not touched.
      expect(sequences[0]).toBe(mySequence);
      expect(tourBlocksOf(sequences[1])).toEqual(demoTourSequence().blocks);
      expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    });

    it("is upgraded on its own, with no install, and without stealing the active timeline", () => {
      useNamedQueryStore.getState().setAll(legacyStoredQueries());
      useSequenceStore.getState().setSequences([mySequence, legacyStoredTour()], "seq-mine");

      expect(upgradeStoredDemoTour()).toBe(true);

      const { sequences, activeSequenceId } = useSequenceStore.getState();
      expect(sequences.map((s) => s.id)).toEqual(["seq-mine", DEMO_TOUR_SEQUENCE_ID]);
      expect(activeSequenceId).toBe("seq-mine");
    });

    it("follows the visitor onto the upgraded tour when the stale one was active", () => {
      useSequenceStore.getState().setSequences([legacyStoredTour()], LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);
      upgradeStoredDemoTour();
      expect(useSequenceStore.getState().activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    });

    it("adds the queries the new beats need, switched off, and leaves the visitor's queries alone", () => {
      const mine = myQuery();
      useNamedQueryStore.getState().setAll([...legacyStoredQueries(), mine]);
      useSequenceStore.getState().setSequences([legacyStoredTour()], LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);

      upgradeStoredDemoTour();

      const named = useNamedQueryStore.getState();
      for (const query of demoTourQueries()) expect(named.byHandle(query.handle)).toBeDefined();
      // The starter the visitor had switched on stays on: their state, not ours.
      expect(named.byHandle(STARTER_HANDLE)?.enabled).toBe(true);
      const added = demoTourQueries()
        .filter((q) => q.handle !== STARTER_HANDLE)
        .map((q) => named.byHandle(q.handle));
      expect(added.every((q) => q?.enabled === false)).toBe(true);
      expect(named.byHandle("mine")).toEqual(mine);
    });

    // Capture inserts into the ACTIVE sequence, and after the old tour that was
    // the tour. Those blocks are the visitor's, so they survive. A block before
    // the first beat stays first; the beats they followed are not in v3 (its
    // beats have their own ids), so the rest go to the end, in order.
    it("keeps blocks the visitor captured into the old tour", () => {
      const early: QueryBlock = { id: "blk-early", enables: [STARTER_HANDLE] };
      const mid: QueryBlock = { id: "blk-mid", enables: [STARTER_HANDLE, "mine"], label: "My step" };
      const late: QueryBlock = { id: "blk-late", enables: ["mine"] };
      const stored = legacyStoredTour([
        { after: null, block: early },
        { after: "tour-b2", block: mid },
        { after: "tour-b6", block: late },
      ]);
      useSequenceStore.getState().setSequences([stored], stored.id);

      upgradeStoredDemoTour();

      const upgraded = useSequenceStore.getState().sequences[0]!;
      expect(upgraded.blocks.map((b) => b.id)).toEqual([
        "blk-early",
        ...demoTourSequence().blocks.map((b) => b.id),
        "blk-mid",
        "blk-late",
      ]);
      // The visitor's blocks are carried over exactly, label included.
      expect(upgraded.blocks.find((b) => b.id === "blk-mid")).toBe(mid);
    });

    // A name the visitor gave an old beat named THAT beat. v3's beats are other
    // beats under other ids, so the name is not carried onto one of them.
    it("does not put an old beat's name on a different new beat", () => {
      const stored = legacyStoredTour();
      stored.blocks[1] = { ...stored.blocks[1]!, label: "Hover practice" };
      useSequenceStore.getState().setSequences([stored], stored.id);

      upgradeStoredDemoTour();

      const upgraded = useSequenceStore.getState().sequences[0]!;
      expect(upgraded.blocks).toEqual(demoTourSequence().blocks);
    });

    // v2 is stale too: a visitor who met the Wikidata-only tour gets this one.
    it("upgrades the v2 tour as well as v1", () => {
      const v2: QuerySequence = { ...legacyStoredTour(), id: "seq-demo-tour-v2" };
      useSequenceStore.getState().setSequences([v2], v2.id);

      upgradeStoredDemoTour();

      const { sequences, activeSequenceId } = useSequenceStore.getState();
      expect(sequences.map((s) => s.id)).toEqual([DEMO_TOUR_SEQUENCE_ID]);
      expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    });

    // Versioned, not content-compared: a CURRENT tour the visitor has edited
    // (renamed a beat, used Update block on one) is theirs to keep, and a
    // content check would revert those edits on every boot.
    it("leaves a current-version tour alone even when the visitor has edited it", () => {
      const edited = demoTourSequence();
      edited.blocks[0] = { ...edited.blocks[0]!, label: "Mine now", enables: ["mine"] };
      useSequenceStore.getState().setSequences([edited], edited.id);
      const before = useSequenceStore.getState().sequences;

      expect(upgradeStoredDemoTour()).toBe(false);
      expect(useSequenceStore.getState().sequences).toBe(before);
    });

    it("does nothing at all when no stale tour is stored", () => {
      useSequenceStore.getState().setSequences([mySequence], "seq-mine");
      const before = useSequenceStore.getState().sequences;
      const queriesBefore = useNamedQueryStore.getState().queries;

      expect(upgradeStoredDemoTour()).toBe(false);
      expect(useSequenceStore.getState().sequences).toBe(before);
      expect(useNamedQueryStore.getState().queries).toBe(queriesBefore);
    });

    // Both present (a stale copy AND the current one): never two tours. The
    // stale copy loses its beats; if the visitor captured blocks into it, it
    // survives as their own timeline holding just those.
    it("strips a stale copy down to the visitor's blocks when the current tour already exists", () => {
      const mine: QueryBlock = { id: "blk-kept", enables: ["mine"] };
      useSequenceStore
        .getState()
        .setSequences(
          [legacyStoredTour([{ after: "tour-b3", block: mine }]), demoTourSequence()],
          DEMO_TOUR_SEQUENCE_ID,
        );

      upgradeStoredDemoTour();

      const { sequences } = useSequenceStore.getState();
      expect(sequences.map((s) => s.id)).toEqual([LEGACY_DEMO_TOUR_SEQUENCE_IDS[0], DEMO_TOUR_SEQUENCE_ID]);
      expect(sequences[0]!.blocks).toEqual([mine]);
    });

    it("drops a stale copy entirely when the current tour exists and nothing in it is the visitor's", () => {
      useSequenceStore
        .getState()
        .setSequences([legacyStoredTour(), demoTourSequence()], LEGACY_DEMO_TOUR_SEQUENCE_IDS[0]);

      upgradeStoredDemoTour();

      const { sequences, activeSequenceId } = useSequenceStore.getState();
      expect(sequences.map((s) => s.id)).toEqual([DEMO_TOUR_SEQUENCE_ID]);
      expect(activeSequenceId).toBe(DEMO_TOUR_SEQUENCE_ID);
    });
  });
});

describe("installDemoTour, the Wikidata source it asks", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
  });

  const starterPlan = () => {
    const producer = useNamedQueryStore.getState().byHandle(STARTER_HANDLE)?.producer;
    return producer?.kind === "remote" ? producer.plan : undefined;
  };

  it("asks the static build's Wikidata source when the Scene has none", () => {
    installDemoTour();
    expect(starterPlan()).toMatchObject({ sourceId: "demo-wikidata", sourceName: "Wikidata" });
  });

  // The server build attaches Wikidata under an id the server minted (`SceneRoute.tsx`).
  it("asks the Scene's own Wikidata source when one is attached", () => {
    useSceneDataSourceStore.getState().attachSource("srv-wikidata-1", "Wikidata", "wikidata");
    installDemoTour();
    expect(starterPlan()).toMatchObject({ sourceId: "srv-wikidata-1", sourceName: "Wikidata" });
  });
});
