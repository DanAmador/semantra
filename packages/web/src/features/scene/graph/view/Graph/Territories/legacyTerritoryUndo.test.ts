// @vitest-environment jsdom
// Review of #124, Important: loading a scene saved before #124 with territories on migrates its
// territory entry into a Grouping line. That migration is part of the load, never a step of its
// own: Cmd+Z right after the load must leave the migrated line where it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { __resetQueryHistoryForTest, undo, useQueryHistoryStore } = await import(
  "@/features/interaction/state/queryHistoryStore"
);
const { TERRITORIES_QUERY_ID } = await import("./territoryQuery");
const { hydrateWorkspace } = await import("@/entities/workspace/workspaceDoc");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { groupingFlagHolders, groupingQueries } = await import("@/entities/query/command/groupingCommands");

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A scene document as a pre-#124 build saved it: one user query and the territory entry, on. */
const legacyDoc = () => ({
  version: 1 as const,
  sources: [],
  namedQueries: [
    {
      id: "q-user",
      handle: "notes",
      label: "notes",
      origin: "user" as const,
      producer: { kind: "pipeline" as const, source: { kind: "all" as const }, effectors: [] },
    },
    {
      id: TERRITORIES_QUERY_ID,
      handle: TERRITORIES_QUERY_ID,
      label: "Territories",
      origin: "system" as const,
      role: "system-projection" as const,
      enabled: true,
      producer: { kind: "pipeline" as const, source: { kind: "all" as const }, effectors: [] },
      params: { radius: 2, mode: "community" },
    },
  ],
});

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
  toast.mockClear();
});

afterEach(() => {
  __resetQueryHistoryForTest();
});

describe("migrating a legacy territory entry is part of loading the scene", () => {
  it("records no undo step: undo right after the load is a no-op for the migrated line", async () => {
    await hydrateWorkspace(legacyDoc() as never);
    await settle();

    const migrated = groupingFlagHolders().outline;
    expect(migrated).toBeDefined();
    expect(useQueryHistoryStore.getState().past).toEqual([]);

    expect(await undo()).toBe(false);
    await settle();
    expect(groupingQueries(useNamedQueryStore.getState().queries).map((q) => q.id)).toEqual([migrated!.id]);
    expect(groupingFlagHolders().outline?.id).toBe(migrated!.id);
  });
});
