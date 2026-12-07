// @vitest-environment jsdom
// #124: Tree mode arranges by the Arrange Grouping; entering it with nothing arranging creates
// `group by folder` (or community, or louvain) with the engine's create command, and one undo
// removes it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { __resetQueryHistoryForTest, undo } = await import("@/features/interaction/state/queryHistoryStore");
const { useSimulationStore } = await import("@/features/scene/graph/simulation/state");
const { useGraphStore } = await import("@/entities/brain/store");
const { createGraphologyBrain } = await import("@/entities/brain/model/graphologyBrain");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { setLiveGrouping, groupingFlagHolders, groupingQueries } = await import(
  "@/entities/query/command/groupingCommands"
);
const { groupingSpecKey } = await import("@/entities/query/model/grouping");

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const initialSimulation = useSimulationStore.getState();
const initialBrain = useGraphStore.getState().brain;

const sceneWithPaths = () => {
  const brain = createGraphologyBrain();
  for (const [id, folder] of [
    ["a", "app"],
    ["b", "app"],
    ["c", "app"],
    ["d", "lib"],
    ["e", "lib"],
    ["f", "lib"],
  ] as const) {
    brain.mutate.addNode(id, {
      id,
      label: id,
      type: "code",
      active: true,
      properties: { source_file: `src/${folder}/${id}.ts`, community: id < "d" ? 1 : 2 },
    });
  }
  return brain;
};

const arrangeSpecKey = () => {
  const arrange = groupingFlagHolders().arrange;
  return arrange ? groupingSpecKey(arrange.producer) : null;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
  useSimulationStore.setState({
    presetsById: initialSimulation.presetsById,
    presetIds: initialSimulation.presetIds,
    activePresetId: "force",
    layoutMode: "force",
    nodeLookup: new Map(),
  });
  useGraphStore.setState({ brain: sceneWithPaths() });
});

afterEach(() => {
  __resetQueryHistoryForTest();
  useGraphStore.setState({ brain: initialBrain });
});

describe("entering Tree mode (#124)", () => {
  it("with nothing arranging, creates `group by folder`, arranging and outlining", () => {
    useSimulationStore.getState().applyPreset("tree");
    expect(useSimulationStore.getState().layoutMode).toBe("tree");
    expect(arrangeSpecKey()).toBe(groupingSpecKey({ keys: [{ kind: "folder" }] }));
    expect(groupingFlagHolders().outline?.id).toBe(groupingFlagHolders().arrange?.id);
  });

  it("one undo removes the Grouping it created", async () => {
    useSimulationStore.getState().applyPreset("tree");
    await settle();
    expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(1);
    expect(await undo()).toBe(true);
    expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(0);
  });

  it("keeps a Grouping that already arranges", () => {
    const byCommunity = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    useSimulationStore.getState().applyPreset("tree");
    expect(groupingFlagHolders().arrange?.id).toBe(byCommunity.id);
    expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(1);
  });

  it("creates nothing for the other presets", () => {
    useSimulationStore.getState().applyPreset("cluster");
    expect(groupingQueries(useNamedQueryStore.getState().queries)).toHaveLength(0);
  });
});
