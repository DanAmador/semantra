// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("@/features/interaction/lib/groupFold", () => ({
  expandHub: (_brain: unknown, id: string) => {
    opened.ids.push(id);
    return true;
  },
}));

import { NodeMenu } from "./NodeMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { EMPTY_FOLD_PLAN, type FoldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";

type Brain = ReturnType<typeof createGraphologyBrain>;

const ids = ["a0", "a1", "a2", "a3"];

/** Four nodes in one folder, folded: `a0` is the hub, the rest hide behind it. */
const foldedFolder = (groupId: string, name: string): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ids) {
    brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Thing", active: true, properties: { source_file: `src/app/${id}.ts` } });
  }
  brain.mutate.updateNode("a0", { foldMemberCount: 4, foldGroupId: groupId, foldRung: 1 });
  for (const id of ids.slice(1)) brain.mutate.updateNode(id, { active: false, foldedInto: "a0" });
  const plan: FoldPlan = {
    ...EMPTY_FOLD_PLAN,
    hubs: new Map([["a0", { hub: "a0", groupId, label: name, rung: 1, members: ids }]]),
  };
  useGraphStore.setState({ brain });
  publishFoldPlan(brain, plan);
  return brain;
};

const items = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  opened.ids = [];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the right-click menu of a folded Group's hub (scene-ux 089)", () => {
  it("is titled with the Group's name and count, and offers Open, Frame and Hide the Group, not the member's items", () => {
    const brain = foldedFolder("placeholder", "top level");
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!.groups[0]!;
    brain.mutate.updateNode("a0", { foldGroupId: group.id });
    publishFoldPlan(brain, { ...EMPTY_FOLD_PLAN, hubs: new Map([["a0", { hub: "a0", groupId: group.id, label: "top level", rung: 1, members: ids }]]) });

    render(<NodeMenu targetId="a0" onClose={() => {}} />);
    expect(screen.getByText("top level · 4 nodes")).toBeTruthy();
    expect(screen.queryByText("A0")).toBeNull();
    expect(items()).toEqual(["Open the GroupClick", "Frame the Group", "Hide the Group"]);
  });

  it("Open opens the Group through expandHub and closes the menu", () => {
    foldedFolder("g", "top level");
    const onClose = vi.fn();
    render(<NodeMenu targetId="a0" onClose={onClose} />);
    fireEvent.click(screen.getByRole("menuitem", { name: /Open the Group/ }));
    expect(opened.ids).toEqual(["a0"]);
    expect(onClose).toHaveBeenCalled();
  });

  it("Frame fits the camera to the hub", () => {
    foldedFolder("g", "top level");
    const dispatchIntent = vi.fn();
    useInteractionHubStore.setState({ dispatchIntent });
    render(<NodeMenu targetId="a0" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Frame the Group" }));
    expect(dispatchIntent).toHaveBeenCalledWith({ type: "cameraFocus", mode: "manual", target: { type: "node", id: "a0" } });
  });

  it("Hide the Group hides its members through the Group's hide Query, and then offers Show", () => {
    const brain = foldedFolder("placeholder", "top level");
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const group = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!.groups[0]!;
    brain.mutate.updateNode("a0", { foldGroupId: group.id });
    publishFoldPlan(brain, { ...EMPTY_FOLD_PLAN, hubs: new Map([["a0", { hub: "a0", groupId: group.id, label: "top level", rung: 1, members: ids }]]) });

    const { unmount } = render(<NodeMenu targetId="a0" onClose={() => {}} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide the Group" }));
    expect(useNamedQueryStore.getState().queries.some((query) => query.action === "hide" && query.id.includes(group.id))).toBe(true);
    unmount();
    render(<NodeMenu targetId="a0" onClose={() => {}} />);
    expect(screen.getByRole("menuitem", { name: "Show the Group" })).toBeTruthy();
  });

  it("offers no Hide for a Group only the fold made, which the Grouping line does not hold", () => {
    foldedFolder("louvain:finer-rung", "Around A0");
    render(<NodeMenu targetId="a0" onClose={() => {}} />);
    expect(screen.getByText("Around A0 · 4 nodes")).toBeTruthy();
    expect(items()).toEqual(["Open the GroupClick", "Frame the Group"]);
  });

  it("leaves the plain node menu to a node that is no hub", () => {
    const brain = foldedFolder("g", "top level");
    brain.mutate.addNode("solo", { id: "solo", label: "Solo", type: "Thing", active: true });
    render(<NodeMenu targetId="solo" onClose={() => {}} />);
    expect(screen.getByText("Solo")).toBeTruthy();
    expect(items()).toContain("Pin node");
    expect(items()).not.toContain("Open the Group");
  });
});
