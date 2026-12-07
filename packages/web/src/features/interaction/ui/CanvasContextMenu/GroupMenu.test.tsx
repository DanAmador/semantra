// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GroupMenu } from "./GroupMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { byId, inGroup } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useRegisterContextMenuProviders } from "@/features/interaction/hooks/useRegisterContextMenuProviders";
import type { ContextMenuIntent } from "@/features/interaction/intents";
import { resolveContextMenuProvider } from "@/features/interaction/menus/contextMenuRegistry";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";
import { useTerritoryHoverStore } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";
import { buildTerritoryModel, territoryGroupFor } from "@/features/scene/graph/view/Graph/Territories/territoryModel";

type Brain = ReturnType<typeof createGraphologyBrain>;

/** Seven nodes in two folders, with two communities that cut across them. */
const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folder: string, community: number) =>
    brain.mutate.addNode(id, {
      id,
      label: id.toUpperCase(),
      type: "Thing",
      active: true,
      properties: { source_file: `src/${folder}/${id}.ts`, community },
    });
  for (const id of ["a0", "a1", "a2", "a3"]) place(id, "app", 1);
  for (const id of ["c0", "c1", "c2"]) place(id, "lib", 2);
  return brain;
};

/** The first territory's Group, for a Grouping on `key`, as the territory layer hovers it. */
const groupOf = (brain: Brain, key: { kind: "folder" } | { kind: "field"; field: string }) => {
  setLiveGrouping({ keys: [key] });
  const outline = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline!;
  return territoryGroupFor(buildTerritoryModel(brain, outline), { kind: "region", index: 0 })!;
};

const menu = (group: ReturnType<typeof groupOf>, onClose = () => {}) =>
  render(<GroupMenu group={group} worldPosition={{ x: 0, y: 0, z: 0 }} screenPosition={{ x: 0, y: 0 }} onClose={onClose} />);

let brain: Brain;
beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  brain = codeGraph();
  useGraphStore.setState({ brain });
});
afterEach(() => {
  cleanup();
  useTerritoryHoverStore.setState({ hover: null });
  vi.restoreAllMocks();
});

describe("territoryGroupFor (#148 M1)", () => {
  it("gives a folder's Group, structural, with the line that outlines it and its members", () => {
    const group = groupOf(brain, { kind: "folder" });
    const line = useNamedQueryStore.getState().queries.find((query) => query.producer.kind === "grouping")!;
    expect(group).toMatchObject({ groupingQueryId: line.id, structural: true });
    expect(group.memberIds.length).toBeGreaterThan(0);
  });

  it("gives a category Group as not structural", () => {
    expect(groupOf(brain, { kind: "field", field: "community" }).structural).toBe(false);
  });
});

describe("GroupMenu (#148 M1)", () => {
  it("names the Group, and keeps the canvas's own actions below its own", () => {
    const group = groupOf(brain, { kind: "folder" });
    menu(group);
    expect(screen.getByText(`${group.name} · ${group.memberIds.length}`)).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Frame the Group" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Add" })).toBeTruthy();
  });

  it("selects the Group's members", () => {
    const group = groupOf(brain, { kind: "folder" });
    menu(group);
    fireEvent.click(screen.getByRole("menuitem", { name: `Select its ${group.memberIds.length} members` }));
    expect([...getSelectedNodeIds()].sort()).toEqual([...group.memberIds].sort());
  });

  it("frames the Group's members through the camera focus intent", () => {
    const dispatchIntent = vi.fn();
    useInteractionHubStore.setState({ dispatchIntent });
    const group = groupOf(brain, { kind: "folder" });
    menu(group);
    fireEvent.click(screen.getByRole("menuitem", { name: "Frame the Group" }));
    expect(dispatchIntent).toHaveBeenCalledWith({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "nodes", ids: [...group.memberIds] },
    });
  });

  it("hides a structural Group's members through a hide Query, and shows them again", () => {
    const group = groupOf(brain, { kind: "folder" });
    const { unmount } = menu(group);
    fireEvent.click(screen.getByRole("menuitem", { name: `Hide ${group.name}` }));
    expect(useNamedQueryStore.getState().queries.some((query) => query.action === "hide" && query.id.includes(group.groupId))).toBe(true);
    unmount();
    menu(group);
    expect(screen.getByRole("menuitem", { name: `Show ${group.name}` })).toBeTruthy();
  });

  it("hides a category Group's members too, on a frozen copy of the Group by, labelled for the Group", () => {
    const group = groupOf(brain, { kind: "field", field: "community" });
    const { unmount } = menu(group);
    fireEvent.click(screen.getByRole("menuitem", { name: `Hide ${group.name}` }));
    const queries = useNamedQueryStore.getState().queries;
    const hide = queries.find((query) => query.action === "hide" && query.id.includes(group.groupId));
    expect(hide).toBeTruthy();
    expect(hide!.parentId).not.toBe(group.groupingQueryId);
    const line = queries.find((query) => query.id === group.groupingQueryId)!;
    expect(line.producer.kind === "grouping" && line.producer.hiddenTerritories).toBeFalsy();
    unmount();
    menu(group);
    expect(screen.getByRole("menuitem", { name: `Show ${group.name}` })).toBeTruthy();
  });
});

describe("the Group menu's paths", () => {
  const link = (source: string, target: string) =>
    brain.mutate.addEdge(`${source}-${target}`, source, target, { id: `${source}-${target}`, source, target, type: "calls", active: true });
  const paths = () => useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("path:"));

  it("joins the Group's members in a path Query named for it", () => {
    for (const [s, t] of [["a0", "a1"], ["a1", "a2"], ["a2", "a3"]] as const) link(s, t);
    const group = groupOf(brain, { kind: "folder" });
    menu(group);
    fireEvent.click(screen.getByRole("menuitem", { name: "Paths joining its members" }));
    expect(paths().map((query) => query.label)).toEqual([`Path: Within ${group.name}`]);
  });

  it("adds the Group to the selection, and makes the path from the selection to it", () => {
    link("c0", "a0");
    const group = groupOf(brain, { kind: "folder" });
    const outside = ["a0", "c0"].find((id) => !group.memberIds.includes(id))!;
    selectNode(outside, "replace");
    menu(group);
    expect(screen.getByRole("menuitem", { name: "Add it to the selection" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Path from the selection to it" }));
    // The path names the Group on a frozen copy of the live Group by, so it keeps meaning it (R16).
    const copy = useNamedQueryStore.getState().queries.find((query) => query.producer.kind === "grouping" && query.id !== group.groupingQueryId)!;
    expect(paths()[0]?.producer).toMatchObject({
      source: { kind: "path", stops: [byId([outside]), inGroup(copy.id, group.groupId)] },
    });
  });
});

describe("the Group menu's provider", () => {
  const intent = (type: "canvas" | "node", id?: string): ContextMenuIntent =>
    ({
      type: "contextMenu",
      target: { type, ...(id ? { id } : {}), worldPosition: { x: 0, y: 0, z: 0 } },
      modifiers: { shift: false, alt: false, ctrl: false, meta: false },
      screenPosition: { x: 10, y: 10 },
    }) as unknown as ContextMenuIntent;

  it("opens the Group menu on the canvas inside a territory, and the canvas menu outside one", () => {
    renderHook(() => useRegisterContextMenuProviders());
    expect(resolveContextMenuProvider(intent("canvas"))?.id).toBe("canvas-menu");
    const group = groupOf(brain, { kind: "folder" });
    useTerritoryHoverStore.setState({
      hover: { groupKey: `g:${group.groupId}`, color: "#fff", card: { name: group.name, count: 1, topMembers: [], dominant: null }, group, clientX: 0, clientY: 0 },
    });
    expect(resolveContextMenuProvider(intent("canvas"))?.id).toBe("group-menu");
    // A node inside the territory still gets its own menu.
    expect(resolveContextMenuProvider(intent("node", "a0"))?.id).toBe("node-menu");
  });
});
