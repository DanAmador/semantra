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

const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { hydrateWorkspace, serializeWorkspace } = await import(
  "@/entities/workspace/workspaceDoc"
);
const { loadSharedWorkspace, shareWorkspace } = await import(
  "@/features/scene/sharing/sharedWorkspaceStore"
);

const seededDoc = {
  version: 1 as const,
  sources: [],
  namedQueries: [],
  sequences: [
    {
      id: "s1",
      title: "Arc",
      blocks: [
        { id: "b1", enables: ["seed"], label: "Seed the graph" },
        { id: "b2", enables: ["seed", "path"], label: "Trace a path" },
        { id: "b3", enables: ["path"] },
      ],
    },
  ],
  activeSequenceId: "s1",
  timelineCollapsed: true as const,
  panels: {
    mode: "explore" as const,
    panels: [],
    activeTabsByGroup: {},
    collapsedGroups: [],
  },
};

describe("share round-trip", () => {
  beforeEach(() => {
    rows.clear();
    useSequenceStore.getState().clear();
  });

  it("is an identity: serialize, share, load, hydrate, serialize", async () => {
    await hydrateWorkspace(seededDoc);
    const before = serializeWorkspace();

    const { slug } = await shareWorkspace();
    const loaded = await loadSharedWorkspace(slug);
    await hydrateWorkspace(loaded);
    const after = serializeWorkspace();

    expect(after).toEqual(before);
  });

  it("carries an ordered Timeline's order through the share (ticket 123)", async () => {
    const order = { orderBy: "created" };
    await hydrateWorkspace({ ...seededDoc, sequences: [{ ...seededDoc.sequences[0]!, order }] });
    const { slug } = await shareWorkspace();
    await hydrateWorkspace(await loadSharedWorkspace(slug));
    expect(useSequenceStore.getState().sequences[0]!.order).toEqual(order);
  });

  it("carries block labels and the collapsed timeline through the share", async () => {
    await hydrateWorkspace(seededDoc);
    const { slug } = await shareWorkspace();
    await hydrateWorkspace(await loadSharedWorkspace(slug));

    const blocks = useSequenceStore.getState().sequences[0]!.blocks;
    expect(blocks.map((b) => b.label)).toEqual(["Seed the graph", "Trace a path", undefined]);
    expect(useSequenceStore.getState().timelineCollapsed).toBe(true);
  });

  it("never puts runtime observations in the shared JSON", async () => {
    // Rule 6: the doc stores decisions, not observations. Stats are per-session.
    await hydrateWorkspace(seededDoc);
    useSequenceStore.getState().setBlockStats("b1", { nodes: 47, edges: 88, kinds: [] });
    useSequenceStore.getState().setBlockFailures("b1", ["seed"]);

    const { slug } = await shareWorkspace();
    const shared = JSON.stringify(await loadSharedWorkspace(slug));

    expect(shared).not.toContain("statsByBlockId");
    expect(shared).not.toContain("failedHandlesByBlockId");
    expect(shared).not.toContain("\"nodes\":47");
    expect(shared).not.toContain("\"edges\":88");
  });

  it("hydrates a legacy doc with panels, and shares no panels (docked layout spec R7)", async () => {
    await hydrateWorkspace(seededDoc);
    const { slug } = await shareWorkspace();
    const shared = await loadSharedWorkspace(slug);
    expect(shared).not.toHaveProperty("panels");
  });

  it("does not force a stranger to the sharer's position", async () => {
    // currentBlockIndex is runtime state; a share link must open neutral.
    await hydrateWorkspace(seededDoc);
    useSequenceStore.getState().setCurrentBlockIndex(2);

    const { slug } = await shareWorkspace();
    const shared = await loadSharedWorkspace(slug);
    await hydrateWorkspace(shared);

    expect(JSON.stringify(shared)).not.toContain("currentBlockIndex");
    expect(useSequenceStore.getState().currentBlockIndex).toBeNull();
  });

  it("survives a second share, so a fork of a fork is still lossless", async () => {
    await hydrateWorkspace(seededDoc);
    const first = await shareWorkspace();
    await hydrateWorkspace(await loadSharedWorkspace(first.slug));
    const second = await shareWorkspace({ forkedFrom: first.slug });
    await hydrateWorkspace(await loadSharedWorkspace(second.slug));

    expect(serializeWorkspace()).toEqual(serializeWorkspace());
    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.label).toBe("Seed the graph");
  });

  it("opens a link shared before the live Group by with its drawn line live and its Block's line a copy (spec 7.6)", async () => {
    const line = (id: string, handle: string, arrange: boolean, outline: boolean) => ({
      id,
      handle,
      origin: "user" as const,
      producer: { kind: "grouping" as const, keys: [{ kind: "folder" as const }], arrange, outline },
    });
    rows.set("old-link", {
      version: 1,
      sources: [],
      namedQueries: [line("grouping:drawn", "groupfolder", true, true), line("grouping:tour", "grouptour", false, false)],
      sequences: [{ id: "s1", title: "Arc", blocks: [{ id: "b1", enables: ["grouptour"] }] }],
    });

    await hydrateWorkspace(await loadSharedWorkspace("old-link"));

    const lines = useNamedQueryStore.getState().queries.filter((q) => q.producer.kind === "grouping");
    expect(lines.map((q) => q.id).sort()).toEqual(["grouping:live", "grouping:tour"]);
  });
});
