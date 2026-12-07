// @vitest-environment jsdom
// #129 (owner ruling on #122 Q2): the legend's eye on a category Group hides only its territory.
// The hidden Groups live on the Grouping line itself (`hiddenTerritories`), so they are a query
// decision like the switches: undone, saved with the scene, carried by a share link and brought
// kept on the line when a Timeline Block applies it to the live Group by (a Block remembers the
// Group by's keys, scope and colours, not which territories were hidden).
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
            Promise.resolve({ data: rows.has(slug) ? { doc: rows.get(slug) } : null, error: null }),
        }),
      }),
    }),
  },
}));

const { hydrateWorkspace, parseWorkspaceDocV1, serializeWorkspace } = await import(
  "@/entities/workspace/workspaceDoc"
);
const { loadSharedWorkspace, shareWorkspace } = await import("@/features/scene/sharing/sharedWorkspaceStore");
const { goToBlock } = await import("@/features/scene/sequence/sequencePlayer");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { setLiveGrouping, groupingQueries, setGroupTerritoryHidden } = await import("./groupingCommands");
const { runQueryCommand } = await import("./runQueryCommand");
const { seedDrawnGrouping } = await import("@/entities/query/__fixtures__/drawnGrouping");

import { groupingSpecKey, type GroupingKey } from "@/entities/query/model/grouping";
import type { QuerySequence } from "@/entities/query/model/querySequence";

const community: GroupingKey = { kind: "field", field: "community" };
const folder: GroupingKey = { kind: "folder" };

const line = (id: string) => groupingQueries(useNamedQueryStore.getState().queries).find((query) => query.id === id)!;

beforeEach(() => {
  rows.clear();
  useNamedQueryStore.getState().clear();
  useSequenceStore.getState().clear();
});

describe("setGroupTerritoryHidden", () => {
  it("records the hidden Groups on the line, sorted, and drops the field when none are left", () => {
    const grouping = setLiveGrouping({ keys: [community] });
    setGroupTerritoryHidden(grouping.id, "field:community=7", true);
    setGroupTerritoryHidden(grouping.id, "field:community=2", true);
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["field:community=2", "field:community=7"]);

    setGroupTerritoryHidden(grouping.id, "field:community=7", false);
    setGroupTerritoryHidden(grouping.id, "field:community=2", false);
    expect("hiddenTerritories" in line(grouping.id).producer).toBe(false);
  });

  it("changes nothing else: not the spec, the switches or the on/off state", () => {
    const grouping = setLiveGrouping({ keys: [community] });
    const before = line(grouping.id);
    setGroupTerritoryHidden(grouping.id, "field:community=1", true);
    const after = line(grouping.id);
    expect(groupingSpecKey(after.producer)).toBe(groupingSpecKey(before.producer));
    expect(after.producer).toMatchObject({ arrange: true, outline: true, enabledSeq: before.producer.enabledSeq });
    expect(after.enabled).toBe(before.enabled);
  });

  it("is one write, and none at all when nothing changes or the line is gone", () => {
    const grouping = setLiveGrouping({ keys: [community] });
    const writes = vi.fn();
    const off = useNamedQueryStore.subscribe(writes);
    setGroupTerritoryHidden(grouping.id, "g", true);
    setGroupTerritoryHidden(grouping.id, "g", true);
    setGroupTerritoryHidden(grouping.id, "other", false);
    setGroupTerritoryHidden("grouping:missing", "g", true);
    off();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("runs as a Grouping command", async () => {
    const grouping = setLiveGrouping({ keys: [community] });
    await runQueryCommand({ family: "grouping", kind: "setTerritoryHidden", id: grouping.id, groupId: "g", hidden: true });
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["g"]);
  });

  // #185: an entry stays until its own Group is shown again. A Group can be away for a while (a
  // Louvain Group is named by one member, and leaves with the Query line that brought it), so
  // no hide or show drops another Group's entry.
  it("a hide or a show leaves every other entry alone, whatever Groups the graph has now", () => {
    const grouping = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    setGroupTerritoryHidden(grouping.id, "louvain:a0", true);
    setGroupTerritoryHidden(grouping.id, "louvain:away", true);
    setGroupTerritoryHidden(grouping.id, "louvain:b0", true);
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["louvain:a0", "louvain:away", "louvain:b0"]);
    setGroupTerritoryHidden(grouping.id, "louvain:a0", false);
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["louvain:away", "louvain:b0"]);
  });

  it("the live line keeps what it hid across a key change and back", () => {
    const grouping = setLiveGrouping({ keys: [community] });
    setGroupTerritoryHidden(grouping.id, "g", true);
    setLiveGrouping({ keys: [folder] });
    setLiveGrouping({ keys: [community] });
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["g"]);
  });
});

describe("hidden territories round-trip", () => {
  it("through the scene serialiser", async () => {
    const grouping = setLiveGrouping({ keys: [community] });
    setGroupTerritoryHidden(grouping.id, "field:community=3", true);
    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();

    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["field:community=3"]);
  });

  it("through a share link", async () => {
    const grouping = setLiveGrouping({ keys: [community] });
    setGroupTerritoryHidden(grouping.id, "field:community=3", true);
    const { slug } = await shareWorkspace();
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(await loadSharedWorkspace(slug));
    expect(line(grouping.id).producer.hiddenTerritories).toEqual(["field:community=3"]);
  });

  it("through a Timeline Block: the copy keeps its hidden Groups and the live Group by takes its keys", async () => {
    const communityLine = seedDrawnGrouping({ keys: [community] }, { enabled: false, arrange: false, outline: false });
    setGroupTerritoryHidden(communityLine.id, "field:community=3", true);
    const folderLine = setLiveGrouping({ keys: [folder] });
    const sequence: QuerySequence = {
      id: "s1",
      title: "Arc",
      blocks: [
        { id: "b1", enables: [folderLine.handle] },
        { id: "b2", enables: [communityLine.handle] },
      ],
    };
    await goToBlock(sequence, 0);
    await goToBlock(sequence, 1);
    // The visit never switches the copy on: it sets the live line.
    expect(line(communityLine.id).enabled).toBe(false);
    expect(line(communityLine.id).producer.hiddenTerritories).toEqual(["field:community=3"]);
    expect(line(folderLine.id).producer.keys).toEqual([community]);
  });
});
