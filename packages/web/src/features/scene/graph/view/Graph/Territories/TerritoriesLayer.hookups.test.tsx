// @vitest-environment jsdom
// The territories layer and the legend (#129 part 2a): it reads the Outline line's hidden
// territories, lights what a legend row points at, and publishes its colours for the legend.
// The layer runs here for real, with R3F, the render runtime and the canvas pointer faked.
import { cleanup, render } from "@testing-library/react";
import { PerspectiveCamera } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const frames = vi.hoisted(() => [] as Array<(state: { camera: unknown }, delta: number) => void>);
const fake = vi.hoisted(() => ({ state: null as unknown, runtime: null as unknown }));
/** The canvas pointer: off the canvas unless a test moves it on. */
const pointer = vi.hoisted(() => ({
  over: { current: false },
  at: { current: { x: 0, y: 0 } },
  onMove: () => {},
}));

vi.mock("@react-three/fiber", () => ({
  useThree: (select: (state: unknown) => unknown) => select(fake.state),
  useFrame: (callback: (state: { camera: unknown }, delta: number) => void) => {
    frames.push(callback);
  },
}));
vi.mock("@/features/scene/graph/runtime/GraphRenderRuntime", () => ({
  useGraphRenderRuntime: () => fake.runtime,
}));
vi.mock("@/features/scene/graph/view/Graph/hoverPickingKit", () => ({
  useCanvasPointerTracker: (options: { onMove: () => void }) => {
    pointer.onMove = options.onMove;
    return {
      isOverRef: pointer.over,
      mousePosRef: pointer.at,
      originRef: { current: { left: 0, top: 0 } },
    };
  },
  useCameraMoved: () => () => false,
}));

const { TerritoriesLayerView } = await import("./TerritoriesLayer");
const { TerritoryField } = await import("./territoryField");
const { EMPTY_FOLD_PLAN } = await import("@/features/scene/derivation/fold/foldPlan");
const { publishFoldPlan } = await import("@/features/scene/derivation/fold/foldPlanStore");
const { useTerritoryHoverStore } = await import("./territoryHoverStore");
const { createGraphologyBrain } = await import("@/entities/brain/model/graphologyBrain");
const { useGraphStore } = await import("@/entities/brain/store");
const { useHoverStore } = await import("@/entities/brain/store/hoverStore");
const { setLiveGrouping } = await import("@/entities/query/command/groupingCommands");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { liveGroupingLine } = await import("@/entities/query/command/groupingCommands");
const { getActiveSelectedIds } = await import("@/features/interaction/state/selectedIds");
const { clearSelection } = await import("@/features/interaction/state/selectionActions");
const { useInteractionHubStore } = await import("@/features/interaction/state/interactionHubStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { getActiveGroupings } = await import("@/features/scene/derivation/groupings/activeGroupings");
const { useGroupColorStore } = await import("@/features/shell/console/groupColors");
const { clearPointedGroup, pointAtGroup, useGroupPointerStore } = await import(
  "@/features/shell/console/groupPointer"
);

type Brain = ReturnType<typeof createGraphologyBrain>;

/** Nine nodes in two folders, three communities; laid out in three clumps. */
const IDS = ["a0", "a1", "a2", "b0", "b1", "b2", "c0", "c1", "c2"];
const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folder: string, community: number, name: string) =>
    brain.mutate.addNode(id, {
      id,
      label: id,
      type: "code",
      active: true,
      properties: { source_file: `src/${folder}/${id}.ts`, community, community_name: name },
    });
  for (const id of ["a0", "a1", "a2"]) place(id, "app", 1, "Alpha");
  for (const id of ["b0", "b1", "b2"]) place(id, "app", 2, "Beta");
  for (const id of ["c0", "c1", "c2"]) place(id, "lib", 3, "Gamma");
  return brain;
};

/** A pool's positions: the nine nodes in three clumps, whatever the pool's capacity. */
const layOut = (capacity: number) => {
  const positionData = new Float32Array(capacity * 4);
  IDS.forEach((_id, slot) => {
    if (slot >= capacity) return;
    const clump = Math.floor(slot / 3);
    positionData.set([clump * 200 + (slot % 3) * 10, 0, 0, 1], slot * 4);
  });
  return positionData;
};

const setUpFakes = () => {
  const parent = document.createElement("div");
  const canvas = document.createElement("canvas");
  parent.appendChild(canvas);
  document.body.appendChild(parent);
  fake.state = {
    gl: {
      extensions: { has: () => true },
      domElement: canvas,
      autoClear: true,
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
      getClearColor: (color: unknown) => color,
      getClearAlpha: () => 0,
      setClearColor: () => undefined,
      clear: () => undefined,
      render: () => undefined,
    },
    size: { width: 800, height: 600 },
    viewport: { dpr: 1 },
  };
  const capacity = 16;
  const positionData = layOut(capacity);
  fake.runtime = {
    nodeGpuPoolRef: {
      current: {
        capacity,
        generation: 0,
        positionData,
        positionTexture: { version: 1 },
        textureSize: 4,
        getHighWaterMark: () => IDS.length,
        getNodeIdAtSlot: (slot: number) => IDS[slot] ?? null,
      },
    },
    meshRef: { current: null },
    nodePositionVersionRef: { current: 1 },
  };
  return parent;
};

const camera = new PerspectiveCamera(50, 800 / 600, 0.1, 10000);
camera.position.set(200, 0, 900);
camera.lookAt(200, 0, 0);
camera.updateMatrixWorld();

/** Runs the frame loop once, then lets the timers the layer schedules (model build, recolour) run. */
const step = async () => {
  for (const frame of frames) frame({ camera }, 1 / 60);
  await new Promise((resolve) => setTimeout(resolve, 5));
};
const settle = async (count = 6) => {
  for (let i = 0; i < count; i += 1) await step();
};

let parent: HTMLDivElement;

beforeEach(() => {
  frames.length = 0;
  useNamedQueryStore.getState().clear();
  useGroupColorStore.setState({ published: null });
  useGroupPointerStore.setState({ pointed: null });
  useTerritoryHoverStore.getState().setHover(null);
  useHoverStore.getState().clearHovered();
  pointer.over.current = false;
  pointer.at.current = { x: 0, y: 0 };
  parent = setUpFakes();
  // The layer mounts a `<primitive>` for R3F; outside a canvas React only warns about it.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  parent.remove();
  vi.restoreAllMocks();
});

const mount = (brain: Brain, hidden: readonly string[] = []) => {
  useGraphStore.setState({ brain });
  const outline = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!;
  render(<TerritoriesLayerView outline={outline} reach={1.5} hidden={hidden} />);
  return outline;
};

describe("the territories layer and the legend (#129)", () => {
  it("publishes its colours by Group id for the legend, families first, for the line it draws", async () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    const outline = mount(brain);
    await settle();

    const published = useGroupColorStore.getState().published;
    expect(published?.groupingQueryId).toBe(line.id);
    const idOf = (label: string) => outline.groups.find((group) => group.label === label)!.id;
    const colors = published!.colorByGroupId;
    for (const label of ["app", "lib", "Alpha", "Beta", "Gamma"]) {
      expect(colors.get(idOf(label)), label).toMatch(/^#[0-9a-f]{6}$/);
    }
    // Families lead, as the legend stacks them.
    expect([...colors.keys()].slice(0, 2).sort()).toEqual([idOf("app"), idOf("lib")].sort());
    // Alpha and Beta are shades of one hue family; Gamma's family is another hue.
    expect(colors.get(idOf("Alpha"))).not.toBe(colors.get(idOf("Beta")));

    cleanup();
    expect(useGroupColorStore.getState().published).toBeNull();
  });

  it("lights what a legend row points at and opens its card there; letting go clears it", async () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "field", field: "community" }] });
    const outline = mount(brain);
    await settle();
    const app = outline.groups.find((group) => group.label === "app")!;

    pointAtGroup({ groupingQueryId: line.id, groupId: app.id, clientX: 120, clientY: 340 });
    await step();
    const hover = useTerritoryHoverStore.getState().hover;
    expect(hover).toMatchObject({ groupKey: `p:${app.id}`, clientX: 120, clientY: 340 });
    expect(hover?.card).toMatchObject({ name: "app", count: 6, inside: { count: 2 } });
    expect(hover?.color).toBe(useGroupColorStore.getState().published!.colorByGroupId.get(app.id));

    clearPointedGroup(app.id);
    await step();
    expect(useTerritoryHoverStore.getState().hover).toBeNull();
  });

  it("ignores a legend row of another Grouping line", async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const outline = mount(brain);
    await settle();
    pointAtGroup({ groupingQueryId: "grouping:other", groupId: outline.groups[0]!.id, clientX: 1, clientY: 1 });
    await step();
    expect(useTerritoryHoverStore.getState().hover).toBeNull();
  });

  it("draws no territory for a hidden Group: pointing at it lights nothing, and it keeps its legend colour", async () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    useGraphStore.setState({ brain });
    const outline = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!;
    const beta = outline.groups.find((group) => group.label === "Beta")!;
    const alpha = outline.groups.find((group) => group.label === "Alpha")!;
    const view = render(<TerritoriesLayerView outline={outline} reach={1.5} hidden={[]} />);
    await settle();
    const betaColor = useGroupColorStore.getState().published!.colorByGroupId.get(beta.id);
    expect(betaColor).toMatch(/^#[0-9a-f]{6}$/);

    // The legend's eye hides Beta's territory.
    view.rerender(<TerritoriesLayerView outline={outline} reach={1.5} hidden={[beta.id]} />);
    await settle();

    pointAtGroup({ groupingQueryId: line.id, groupId: beta.id, clientX: 5, clientY: 5 });
    await step();
    expect(useTerritoryHoverStore.getState().hover).toBeNull();

    pointAtGroup({ groupingQueryId: line.id, groupId: alpha.id, clientX: 5, clientY: 5 });
    await step();
    expect(useTerritoryHoverStore.getState().hover?.card.name).toBe("Alpha");
    // Its nodes stay in the scene: only the territory is gone. Its legend row keeps its swatch.
    expect(brain.graph.hasNode("b0")).toBe(true);
    expect(useGroupColorStore.getState().published!.colorByGroupId.get(beta.id)).toBe(betaColor);
  });
});

describe("the ordered Timeline's current step (ticket 128)", () => {
  /** A Timeline over `community` standing on its second step, and the Scene divided by its steps. */
  const standOnStep = (index: number | null) => {
    useSequenceStore.setState({
      sequences: [
        {
          id: "order-by:t",
          title: "By community",
          order: { orderBy: "community" },
          blocks: [1, 2, 3].map((value) => ({ id: `t:${value}`, label: `community ${value}`, enables: [] })),
        },
      ],
      activeSequenceId: "order-by:t",
      currentBlockIndex: index,
    });
  };
  const marks = () => vi.spyOn(TerritoryField.prototype, "setGroupColors");
  const lastMarked = (spy: ReturnType<typeof marks>) => [...(spy.mock.lastCall?.[2] ?? [])].sort();
  const lastDisplay = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.lastCall?.[0] as { hoverMarked: boolean };

  afterEach(() => useSequenceStore.getState().clear());

  it("lights the current step's regions as a legend row would, with no card, after the legend's pointer", async () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [{ kind: "order", field: "community" }] });
    standOnStep(null);
    const outline = mount(brain);
    const stepTwo = outline.groups.find((group) => group.label === "community 2")!;
    await settle();
    const colors = marks();
    const display = vi.spyOn(TerritoryField.prototype, "setDisplay");

    // What a legend row marks for that Group.
    pointAtGroup({ groupingQueryId: line.id, groupId: stepTwo.id, clientX: 5, clientY: 5 });
    await step();
    const pointed = lastMarked(colors);
    expect(pointed.length).toBeGreaterThan(0);
    clearPointedGroup(stepTwo.id);
    await step();

    standOnStep(1);
    await settle(40);
    expect(lastMarked(colors)).toEqual(pointed);
    expect(lastDisplay(display).hoverMarked).toBe(true);
    expect(useTerritoryHoverStore.getState().hover).toBeNull();

    // The legend's pointer wins while it points, and the step comes back after.
    const stepThree = outline.groups.find((group) => group.label === "community 3")!;
    pointAtGroup({ groupingQueryId: line.id, groupId: stepThree.id, clientX: 5, clientY: 5 });
    await step();
    expect(lastMarked(colors)).not.toEqual(pointed);
    clearPointedGroup(stepThree.id);
    await settle(2);
    expect(lastMarked(colors)).toEqual(pointed);
    expect(lastDisplay(display).hoverMarked).toBe(true);

    // No step standing: nothing lit.
    standOnStep(null);
    await settle(40);
    expect(lastDisplay(display).hoverMarked).toBe(false);
  });

  it("lights nothing once the Group by is not the Timeline's steps", async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    standOnStep(1);
    mount(brain);
    const display = vi.spyOn(TerritoryField.prototype, "setDisplay");
    await settle();
    expect(lastDisplay(display).hoverMarked).toBe(false);
  });
});

describe("when the node pool grows", () => {
  interface FakePool {
    capacity: number;
    generation: number;
    positionData: Float32Array;
    textureSize: number;
    getHighWaterMark: () => number;
  }
  const fakePool = () => (fake.runtime as { nodeGpuPoolRef: { current: FakePool } }).nodeGpuPoolRef.current;

  it("territories reach the slots past the old capacity", async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    // A pool of 4 slots holding the first three nodes: the layer sizes its field to it.
    const pool = fakePool();
    pool.capacity = 4;
    pool.generation = 0;
    pool.textureSize = 2;
    pool.positionData = layOut(4);
    pool.getHighWaterMark = () => 3;
    mount(brain);
    await settle();

    // It fills up and grows (as `NodeGpuPool` does): the nine nodes now take slots 0..8.
    pool.capacity = 16;
    pool.generation = 1;
    pool.textureSize = 4;
    pool.positionData = layOut(16);
    pool.getHighWaterMark = () => IDS.length;
    (fake.runtime as { nodePositionVersionRef: { current: number } }).nodePositionVersionRef.current += 1;
    await settle();

    // Gamma sits in slots 6..8, past the old capacity: its territory answers a pick.
    pointer.over.current = true;
    pointer.at.current = { x: 553, y: 300 };
    pointer.onMove();
    await step();
    expect(useTerritoryHoverStore.getState().hover?.card.name).toBe("Gamma");
  });
});

describe("a hovered node's name over its territory (#224)", () => {
  it("opens no Group card while a node is hovered; empty territory opens it as before", async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    mount(brain);
    await settle();

    // The cursor rests in Beta's territory, between its nodes: the card names Beta.
    pointer.over.current = true;
    pointer.at.current = { x: 400, y: 300 };
    pointer.onMove();
    await step();
    expect(useTerritoryHoverStore.getState().hover?.card.name).toBe("Beta");

    // It lands on one of Beta's nodes: the node is the subject, its Group's card goes.
    useHoverStore.getState().setHoveredNode("b1");
    await step();
    expect(useTerritoryHoverStore.getState().hover).toBeNull();
    pointer.at.current = { x: 401, y: 300 };
    pointer.onMove();
    await step();
    expect(useTerritoryHoverStore.getState().hover).toBeNull();

    // Off the node, on empty territory again: the card is back, without another move.
    useHoverStore.getState().setHoveredNode(null);
    await step();
    expect(useTerritoryHoverStore.getState().hover?.card.name).toBe("Beta");
  });
});

// quiet-scene/136: a Group's name is the place for its card and its clicks. Resting on empty
// territory keeps the Group for a right-click's menu but asks for no card; one click on the name
// selects and frames the Group, and only the second click of a double click collapses it.
describe("a Group's name (quiet-scene/136)", () => {
  const nameOf = (label: string) =>
    [...parent.querySelectorAll<HTMLButtonElement>("button[data-territory-name]")].find((button) =>
      button.getAttribute("aria-label")?.startsWith(`${label},`),
    )!;
  /** Mounts the community Grouping and runs frames until the names are on the overlay. */
  const mountNamed = async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    mount(brain);
    await settle();
    // In this harness the names are placed once the pointer moves over the canvas, not on the first rest alone.
    pointer.over.current = true;
    pointer.at.current = { x: 400, y: 300 };
    pointer.onMove();
    for (let i = 0; i < 40 && !nameOf("Beta"); i += 1) await step();
    expect(nameOf("Beta")).toBeTruthy();
  };
  const click = (element: HTMLElement, detail: number) =>
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));

  it("resting on empty territory asks for no card; resting on the name does", async () => {
    await mountNamed();

    pointer.over.current = true;
    pointer.at.current = { x: 400, y: 300 };
    pointer.onMove();
    await step();
    const inside = useTerritoryHoverStore.getState().hover;
    expect(inside?.group?.name).toBe("Beta");
    expect(inside?.named).toBeFalsy();

    nameOf("Beta").dispatchEvent(new Event("pointerenter"));
    expect(useTerritoryHoverStore.getState().hover).toMatchObject({ named: true, card: { name: "Beta", count: 3 } });
  });

  it("one click selects and frames the Group without folding it; a double click collapses it", async () => {
    await mountNamed();
    clearSelection();
    const fold = () => liveGroupingLine(useNamedQueryStore.getState().queries)!.producer.fold;
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    const beta = nameOf("Beta");

    click(beta, 1);
    expect([...getActiveSelectedIds()].sort()).toEqual(["b0", "b1", "b2"]);
    expect(fold()).toBeUndefined();
    expect(dispatch.mock.calls.at(-1)![1]).toMatchObject({
      type: "cameraFocus",
      target: { type: "nodes", ids: ["b0", "b1", "b2"] },
    });

    click(beta, 2);
    expect(fold()?.shut).toHaveLength(1);
    expect(dispatch.mock.calls.at(-1)![1]).toMatchObject({ type: "cameraFocus", target: { type: "node" } });
  });

  it("Shift collects the Group and folds nothing, even on a double click", async () => {
    await mountNamed();
    const beta = nameOf("Beta");
    for (const detail of [1, 2]) {
      beta.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail, shiftKey: true }));
    }
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)!.producer.fold).toBeUndefined();
  });
});

describe("a folded Group keeps seeding its territory (ticket semantra/supernodes/045)", () => {
  const hubOf = new Map([
    ["a1", "a0"],
    ["a2", "a0"],
  ]);
  const plan = { ...EMPTY_FOLD_PLAN, hubOf };

  afterEach(() => publishFoldPlan(useGraphStore.getState().brain, EMPTY_FOLD_PLAN));

  /** Which slots the layer asked the field to keep, from the last `writeSlotGroups` call. */
  const keptSlots = (write: { mock: { calls: unknown[][] } }): number[] => {
    const call = write.mock.calls.at(-1)!;
    const count = call[0] as number;
    const keepOfSlot = call[2] as ((slot: number) => boolean) | undefined;
    return keepOfSlot ? Array.from({ length: count }, (_unused, slot) => slot).filter((slot) => keepOfSlot(slot)) : [];
  };

  it("keeps the members the fold hides behind their hub, and no others", async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const write = vi.spyOn(TerritoryField.prototype, "writeSlotGroups");
    useGraphStore.setState({ brain });
    publishFoldPlan(brain, plan);
    mount(brain);
    await settle();
    // a1 and a2 are slots 1 and 2.
    expect(keptSlots(write)).toEqual([1, 2]);
  });

  it("keeps nobody with no fold, and writes the slots again when the fold changes", async () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const write = vi.spyOn(TerritoryField.prototype, "writeSlotGroups");
    mount(brain);
    await settle();
    expect(keptSlots(write)).toEqual([]);

    const writes = write.mock.calls.length;
    publishFoldPlan(brain, plan);
    await settle();
    expect(write.mock.calls.length).toBeGreaterThan(writes);
    expect(keptSlots(write)).toEqual([1, 2]);

    publishFoldPlan(brain, EMPTY_FOLD_PLAN);
    await settle();
    expect(keptSlots(write)).toEqual([]);
  });
});
