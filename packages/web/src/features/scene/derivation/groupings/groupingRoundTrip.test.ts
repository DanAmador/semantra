// @vitest-environment jsdom
// #123: a Grouping line is an ordinary user query, so it is saved with the scene, travels in a
// share link and is switched by Timeline Blocks. This also fixes "Blocks don't carry
// territories" (#105): a Block that turns a Grouping line back on brings back what it arranged
// and outlined.
import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = new Map<string, unknown>();

vi.mock("@/shared/api/supabaseClient", () => ({
  isSupabaseConfigured: () => true,
  supabase: {
    from: () => ({
      insert: (row: { slug: string; doc: unknown }) => {
        rows.set(row.slug, row.doc);
        return Promise.resolve({ error: null });
      },
      select: () => ({
        eq: (_column: string, slug: string) => ({
          maybeSingle: () =>
            Promise.resolve({
              data: rows.has(slug) ? { doc: rows.get(slug) } : null,
              error: null,
            }),
        }),
      }),
    }),
  },
}));

const { hydrateWorkspace, parseWorkspaceDocV1, serializeWorkspace } = await import(
  "@/entities/workspace/workspaceDoc"
);
const { loadSharedWorkspace, shareWorkspace } = await import(
  "@/features/scene/sharing/sharedWorkspaceStore"
);
const { goToBlock } = await import("@/features/scene/sequence/sequencePlayer");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { freezeLiveGrouping, setLiveGrouping, setGroupColor, groupingFlagHolders, groupingQueries } = await import(
  "@/entities/query/command/groupingCommands"
);
const { captureBlock } = await import("@/entities/query/model/querySequence");
const { statusHasError } = await import("@/entities/query/model/namedQuery");

import { groupingMembershipFor } from "./activeGroupings";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { byKind } from "@/entities/query/model/derivedQuery";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import type { QuerySequence } from "@/entities/query/model/querySequence";
import { graphFactsFor } from "@/features/graph-facts/graphFacts";

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };

const groupings = () => groupingQueries(useNamedQueryStore.getState().queries);

/**
 * A kept frozen copy (scoped, switched off, drawing nothing) and the live Group by on the
 * community key, as a Workspace saved since the live Group by holds them. An older Workspace's
 * listed lines migrate on load (`legacyGroupings.test.ts`).
 */
const seedTwoLines = () => {
  const folderLine = seedDrawnGrouping(
    { keys: [folder, community], scope: byKind("code") },
    { enabled: false, arrange: false, outline: false }
  );
  setLiveGrouping({ keys: [community] });
  const communityLine = groupings().find((line) => line.id === LIVE_GROUPING_ID)!;
  return { folderLine, communityLine };
};

beforeEach(() => {
  rows.clear();
  useNamedQueryStore.getState().clear();
  useSequenceStore.getState().clear();
});

describe("Groupings round-trip", () => {
  it("through the scene serialiser: keys, scope, switches and the on/off state all come back", async () => {
    seedTwoLines();
    const before = groupings();
    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    expect(doc.namedQueries.filter((query: { producer: { kind: string } }) => query.producer.kind === "grouping")).toHaveLength(2);
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();

    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);

    expect(groupings()).toEqual(before);
    expect(groupingFlagHolders().outline?.id).toBe(LIVE_GROUPING_ID);
  });

  it("the live Group by comes back with its keys, scope, switches and Groups' colours", async () => {
    setLiveGrouping({ keys: [folder, community], scope: byKind("code") });
    setGroupColor(LIVE_GROUPING_ID, "src", "#ff0000");
    const before = serializeWorkspace().namedQueries;
    expect(before.find((query) => query.id === LIVE_GROUPING_ID)).toMatchObject({ origin: "system" });

    const { slug } = await shareWorkspace();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(await loadSharedWorkspace(slug));

    expect(serializeWorkspace().namedQueries).toEqual(before);
    expect(groupings().map((line) => line.id)).toEqual([LIVE_GROUPING_ID]);
    expect(groupings()[0]!.producer.groupColors).toEqual({ src: "#ff0000" });
  });

  it("an order key comes back through a save and a share link (ticket 127)", async () => {
    setLiveGrouping({ keys: [{ kind: "order", field: "created", unit: "month" }, community] });
    const before = serializeWorkspace();
    const keysOf = () => groupings().find((line) => line.id === LIVE_GROUPING_ID)!.producer.keys;
    expect(keysOf()).toEqual([{ kind: "order", field: "created", unit: "month" }, community]);

    const doc = JSON.parse(JSON.stringify(before));
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    expect(keysOf()).toEqual([{ kind: "order", field: "created", unit: "month" }, community]);

    const { slug } = await shareWorkspace();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(await loadSharedWorkspace(slug));
    expect(serializeWorkspace().namedQueries).toEqual(before.namedQueries);
  });

  it("through a share link", async () => {
    const { communityLine } = seedTwoLines();
    const before = serializeWorkspace();

    const { slug } = await shareWorkspace();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(await loadSharedWorkspace(slug));

    expect(serializeWorkspace().namedQueries).toEqual(before.namedQueries);
    expect(groupingFlagHolders().arrange?.id).toBe(communityLine.id);
  });

  it("through Timeline Blocks: a Block brings back the Group by it captured, with its scope and Groups' colours", async () => {
    setLiveGrouping({ keys: [folder, community], scope: byKind("code") });
    setGroupColor(LIVE_GROUPING_ID, "src", "#ff0000");
    // Capturing the scene records the Group by as its frozen copy, never the live line.
    const folderCopy = freezeLiveGrouping()!;
    expect(captureBlock(useNamedQueryStore.getState().queries, { extraHandles: [folderCopy.handle] }).enables).toEqual([
      folderCopy.handle,
    ]);
    setLiveGrouping({ keys: [community] });
    const communityCopy = freezeLiveGrouping()!;

    const sequence: QuerySequence = {
      id: "s1",
      title: "Arc",
      blocks: [
        { id: "b1", enables: [folderCopy.handle] },
        { id: "b2", enables: [communityCopy.handle] },
      ],
    };
    const live = () => groupings().find((line) => line.id === LIVE_GROUPING_ID)!;

    const first = await goToBlock(sequence, 0);
    expect(first).toMatchObject({ missingHandles: [], failedHandles: [] });
    expect(live().producer).toMatchObject({
      keys: [folder, community],
      scope: byKind("code"),
      groupColors: { src: "#ff0000" },
      arrange: true,
      outline: true,
    });
    expect(live().enabled).not.toBe(false);
    expect(groupingFlagHolders().arrange?.id).toBe(LIVE_GROUPING_ID);
    expect(statusHasError(useNamedQueryStore.getState().status[folderCopy.handle])).toBe(false);

    await goToBlock(sequence, 1);
    expect(live().producer.keys).toEqual([community]);
    expect(live().producer).not.toHaveProperty("scope");
    expect(groupingFlagHolders().outline?.id).toBe(LIVE_GROUPING_ID);
    // The copies never switched.
    expect(groupings().filter((line) => line.id !== LIVE_GROUPING_ID).every((line) => !line.producer.arrange)).toBe(true);
  });

  // #216: a Graph fact is worked out again, never kept. The line keeps only the fact's name and its
  // Bands; no node's number of links goes into a saved Workspace or a share link.
  it("carries a Graph fact's line by name only, and keeps no node's value of it", async () => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b", "c"]) {
      brain.mutate.addNode(id, { id, label: id, type: "file", active: true, properties: { sourceId: "d1" } });
    }
    brain.mutate.addEdge("ab", "a", "b", { id: "ab", source: "a", target: "b", type: "imports" });
    useGraphStore.setState({ brain });
    const links: GroupingKey = { kind: "number", number: { of: "fact", fact: "number of links" }, bands: { count: 2 } };
    setLiveGrouping({ keys: [links] });
    // The facts are worked out (the Grouping reads them) before anything is saved.
    expect(graphFactsFor(brain).of("a")).toMatchObject({ "number of links": 1 });
    expect(groupingMembershipFor(brain, { keys: [links] }).membership.groups.length).toBe(2);

    const saved = JSON.stringify(serializeWorkspace());
    const { slug } = await shareWorkspace();
    const shared = JSON.stringify(await loadSharedWorkspace(slug));
    for (const doc of [saved, shared]) {
      expect(doc).toContain('"fact":"number of links"');
      // A value would be `"number of links":1`; the key names the fact as a value, never as a key.
      expect(doc).not.toMatch(/"number of links"\s*:/);
    }

    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(JSON.parse(shared));
    expect(groupings().map((line) => line.label)).toEqual(["group by number of links in 2 bands"]);
  });
});
