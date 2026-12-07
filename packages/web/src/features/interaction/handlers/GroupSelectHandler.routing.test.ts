import type { Camera, Raycaster, WebGLRenderer } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { createInteractionHandlers } from "@/features/interaction/createInteractionHandlers";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { useSelectionPartsStore } from "@/features/interaction/state/selectionParts";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";
import { useTerritoryHoverStore, type TerritoryHoverGroup } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";
import { buildTerritoryModel, territoryGroupFor } from "@/features/scene/graph/view/Graph/Territories/territoryModel";
import { useCameraDirectorStore } from "@/shared/store/cameraDirectorStore";

// #124: a click inside a territory selects its Group, through the Scene's own handler chain
// (`createInteractionHandlers`, in its registration order): a node under the cursor wins, a
// click outside every territory clears as before, and no click moves the camera (#127).

type Brain = ReturnType<typeof createGraphologyBrain>;

const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folder: string) =>
    brain.mutate.addNode(id, {
      id,
      label: id.toUpperCase(),
      type: "Thing",
      active: true,
      properties: { source_file: `src/${folder}/${id}.ts` },
    });
  for (const id of ["a0", "a1", "a2", "a3"]) place(id, "app");
  for (const id of ["c0", "c1", "c2"]) place(id, "lib");
  return brain;
};

const ref = <T>(current: T) => ({ current });

const registerSceneHandlers = () => {
  const handlers = createInteractionHandlers({
    camera: {} as Camera,
    raycaster: {} as Raycaster,
    gl: { domElement: {} } as unknown as WebGLRenderer,
    nodeLookupRef: ref(new Map()),
    nodeGpuPoolRef: ref({ readPosition: () => null }) as never,
    accumulatorRef: ref({ getNodeVisualState: () => undefined }) as never,
    stateRefs: {
      cameraControlsActiveRef: ref(false),
      isDragActiveRef: ref(false),
      simulationInProgressRef: ref(false),
      sinkSelectionRef: ref({ selectedSink: null, isEditing: false }),
    },
  });
  const hub = useInteractionHubStore.getState();
  for (const [name, handler] of Object.entries(handlers)) hub.registerHandler(name, handler);
};

const pointAt = (group: TerritoryHoverGroup | null) =>
  useTerritoryHoverStore.setState({
    hover: group
      ? {
          groupKey: `g:${group.groupId}`,
          color: "#fff",
          card: { name: group.name, count: group.memberIds.length, topMembers: [], dominant: null },
          group,
          clientX: 10,
          clientY: 10,
        }
      : null,
  });

const clickNode = (id: string) =>
  useInteractionHubStore.getState().dispatchIntent({ type: "selectEnd", target: { type: "node", id }, wasDrag: false });

const clickCanvas = () =>
  useInteractionHubStore.getState().dispatchIntent({ type: "clear", target: { type: "canvas", id: null }, source: "pointer" });

const selected = () => [...getSelectedNodeIds()].sort();

const director = {
  focusAndFrameSphere: vi.fn(async () => {}),
  focusOn: vi.fn(),
  supersedeFocus: vi.fn(),
};

let group: TerritoryHoverGroup;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  useInteractionHubStore.getState().registry.clear();
  const brain = codeGraph();
  useGraphStore.setState({ brain });
  setLiveGrouping({ keys: [{ kind: "folder" }] });
  const outline = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!;
  group = territoryGroupFor(buildTerritoryModel(brain, outline), { kind: "region", index: 0 })!;
  registerSceneHandlers();
  useCameraDirectorStore.setState({ director: director as never });
  for (const spy of Object.values(director)) spy.mockClear();
});

afterEach(() => {
  useInteractionHubStore.getState().registry.clear();
  useTerritoryHoverStore.setState({ hover: null });
  useCameraDirectorStore.setState({ director: null });
  clearSelection("all");
});

describe("a click in the Scene, with territories on (#124)", () => {
  it("inside a territory, with no node under the cursor, selects the Group as one part", () => {
    pointAt(group);
    clickCanvas();
    expect(selected()).toEqual([...group.memberIds].sort());
    expect(useSelectionPartsStore.getState().parts).toMatchObject([{ kind: "group", label: group.name }]);
  });

  // Ticket semantra/supernodes/046, review fix (ruling R): the background of a territory is also
  // the fit-graph double click and the clear-selection click, so it never folds. Only the name
  // label and the legend row shut a Group.
  it("never folds the Group: not on the first click, the second (members already selected), nor a double click", () => {
    pointAt(group);
    clickCanvas();
    clickCanvas();
    clickCanvas();
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)!.producer.fold).toBeUndefined();
  });

  it("on a node inside a territory, selects the node, not the Group", () => {
    pointAt(group);
    const node = group.memberIds[0]!;
    clickNode(node);
    expect(selected()).toEqual([node]);
  });

  it("outside every territory, clears the selection as before", () => {
    pointAt(group);
    clickCanvas();
    pointAt(null);
    clickCanvas();
    expect(selected()).toEqual([]);
  });

  it("never moves the camera (#127)", () => {
    pointAt(group);
    clickCanvas();
    clickNode(group.memberIds[0]!);
    pointAt(null);
    clickCanvas();
    for (const spy of Object.values(director)) expect(spy).not.toHaveBeenCalled();
  });
});
