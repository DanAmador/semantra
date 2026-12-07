// @vitest-environment jsdom
// Re-review of #124, finding A: a static-demo boot into a share link restores the locally saved
// scene in `main.tsx`'s bootstrap, BEFORE React mounts and so before any territory module loads.
// The legacy territory migration must still land inside that restore, never as an undo step of
// its own. This test boots that path WITHOUT the territory modules: importing one fails the test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/scene/graph/view/Graph/Territories/territoryQuery", () => {
  throw new Error("the territory module loaded: the migration would depend on import order again");
});
vi.mock("@/features/scene/graph/view/Graph/Territories/TerritoriesLayer", () => {
  throw new Error("the territories layer loaded: the migration would depend on import order again");
});

const { STATIC_WORKSPACE_KEY, restoreStaticWorkspace } = await import(
  "@/features/scene/persistence/staticWorkspacePersistence"
);
const { __resetQueryHistoryForTest, undo, useQueryHistoryStore } = await import(
  "@/features/interaction/state/queryHistoryStore"
);
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { groupingFlagHolders, groupingQueries } = await import("@/entities/query/command/groupingCommands");
const { groupingSpecKey } = await import("@/entities/query/model/grouping");
const { LEGACY_OUTLINE_SPEC, TERRITORIES_QUERY_ID } = await import("./legacyTerritories");

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The scene a pre-#124 build saved: one user query and the territory entry, switched on. */
const LEGACY_DOC = {
  version: 1,
  sources: [],
  namedQueries: [
    {
      id: "q-user",
      handle: "notes",
      label: "notes",
      origin: "user",
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    },
    {
      id: TERRITORIES_QUERY_ID,
      handle: TERRITORIES_QUERY_ID,
      label: "Territories",
      origin: "system",
      role: "system-projection",
      enabled: true,
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
      params: { radius: 2.5, mode: "community" },
    },
  ],
};

beforeEach(() => {
  localStorage.clear();
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
  toast.mockClear();
});

afterEach(() => {
  localStorage.clear();
  __resetQueryHistoryForTest();
});

describe("restoring a pre-#124 scene at boot, before any territory module loads", () => {
  it("migrates the territory entry inside the restore: the Grouping outlines, and undo is a no-op for it", async () => {
    localStorage.setItem(STATIC_WORKSPACE_KEY, JSON.stringify(LEGACY_DOC));

    await restoreStaticWorkspace();
    await settle();

    const queries = useNamedQueryStore.getState().queries;
    const lines = groupingQueries(queries);
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(groupingSpecKey(line.producer)).toBe(groupingSpecKey(LEGACY_OUTLINE_SPEC));
    expect(line.id).toBe("grouping:live");
    expect(groupingFlagHolders().outline?.id).toBe(line.id);
    expect(line.producer.arrange).toBe(false);
    const entry = queries.find((query) => query.id === TERRITORIES_QUERY_ID)!;
    expect(entry.enabled).toBe(false);
    expect(entry.params?.radius).toBe(2.5);

    // Part of the load: nothing to undo, and the migrated line stays.
    expect(useQueryHistoryStore.getState().past).toEqual([]);
    expect(await undo()).toBe(false);
    await settle();
    expect(groupingQueries(useNamedQueryStore.getState().queries).map((query) => query.id)).toEqual([line.id]);
    expect(groupingFlagHolders().outline?.id).toBe(line.id);
  });
});

describe("restoring a Workspace saved with listed Group by lines at boot", () => {
  it("opens it with the live Group by and a stored tour line that still arranged cleared, never as an undo step", async () => {
    const tourLine = {
      id: "grouping:tour-folder",
      handle: "groupfolder",
      origin: "user",
      enabled: false,
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
    };
    localStorage.setItem(
      STATIC_WORKSPACE_KEY,
      JSON.stringify({
        version: 1,
        sources: [],
        namedQueries: [
          tourLine,
          {
            id: "grouping:mine",
            handle: "groupkind",
            origin: "user",
            producer: { kind: "grouping", keys: [{ kind: "field", field: "kind" }], arrange: true, outline: true },
          },
        ],
        sequences: [{ id: "tour", title: "Tour", blocks: [{ id: "b", enables: ["groupfolder"] }] }],
      })
    );

    await restoreStaticWorkspace();
    await settle();

    const lines = groupingQueries(useNamedQueryStore.getState().queries);
    expect(lines.map((query) => query.id).sort()).toEqual(["grouping:live", "grouping:tour-folder"]);
    expect(lines.find((query) => query.id === "grouping:tour-folder")?.producer).toMatchObject({
      arrange: false,
      outline: false,
    });
    expect(groupingFlagHolders().outline?.id).toBe("grouping:live");
    expect(useQueryHistoryStore.getState().past).toEqual([]);
  });
});

