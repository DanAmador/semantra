import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  canMakePath,
  createPathFromParts,
  createPathFromSelection,
  finishPathAtGroup,
  runPathFromSelection,
} from "./pathFromSelection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { byId, inGroup } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { collapseGroup } from "@/features/interaction/lib/groupFold";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";
import { groupingMembershipFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

vi.mock("sonner", () => ({ toast: vi.fn() }));

type Brain = ReturnType<typeof createGraphologyBrain>;

/**
 * Frame, Fork and Wheel joined by contact links, a lone Bell, and an Assembly that contains Frame
 * and Wheel: the containment is a shortcut a path must not take while contact joins them.
 */
const bike = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["frame", "fork", "wheel", "bell", "assembly", "saddle"]) {
    const side = ["frame", "fork", "saddle"].includes(id) ? { side: "front" } : {};
    brain.mutate.addNode(id, { id, label: id[0]!.toUpperCase() + id.slice(1), type: "Part", active: true, properties: side });
  }
  const link = (source: string, target: string, type: string) =>
    brain.mutate.addEdge(`${source}-${target}`, source, target, { id: `${source}-${target}`, source, target, type, active: true });
  link("frame", "fork", "contact");
  link("fork", "wheel", "contact");
  link("assembly", "frame", "contains");
  link("assembly", "wheel", "contains");
  link("assembly", "saddle", "contains");
  return brain;
};

const pathQueries = (): NamedQuery[] => useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("path:"));

let brain: Brain;
beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  brain = bike();
  useGraphStore.setState({ brain });
});
afterEach(() => {
  clearSelection("all");
  useInteractivePathStore.getState().deactivate();
});

describe("a path made from the selection", () => {
  it("is a Query of its own: a highlighting path through the parts, named for them", () => {
    const id = createPathFromParts(brain, [
      { kind: "node", nodeIds: ["frame"] },
      { kind: "node", nodeIds: ["wheel"] },
    ]);
    const [query] = pathQueries();
    expect(query).toMatchObject({
      id,
      label: "Path: Frame → Wheel",
      origin: "user",
      action: "highlight",
      target: "both",
      labelsEnabled: true,
      producer: { kind: "pipeline", source: { kind: "path", stops: [byId(["frame"]), byId(["wheel"])] } },
    });
    // Drawn in the path look, through Fork, not through the Assembly that contains both.
    expect([...evaluateTraversal(brain, [query!]).pathEdgeKeys].sort()).toEqual(["fork-wheel", "frame-fork"]);
  });

  it("walks containment only when nothing else joins the parts", () => {
    createPathFromParts(brain, [
      { kind: "node", nodeIds: ["frame"] },
      { kind: "node", nodeIds: ["saddle"] },
    ]);
    const [query] = pathQueries();
    expect(query!.producer).toMatchObject({ source: { kind: "path", stops: [byId(["frame"]), byId(["saddle"])] } });
    expect((query!.producer as { source: { avoid?: string[] } }).source.avoid).toBeUndefined();
    expect([...evaluateTraversal(brain, [query!]).pathEdgeKeys].sort()).toEqual(["assembly-frame", "assembly-saddle"]);
  });

  it("joins one Group's members, named for the Group", () => {
    createPathFromParts(brain, [{ kind: "group", label: "Front", nodeIds: ["frame", "wheel"] }]);
    expect(pathQueries().map((query) => query.label)).toEqual(["Path: Within Front"]);
  });

  it("makes a Group part that knows its Grouping line a Group stop, which follows the Group (#233)", () => {
    const spec = { keys: [{ kind: "field" as const, field: "side" }] };
    const line = setLiveGrouping(spec);
    const front = groupingMembershipFor(brain, spec).membership.groups.find((group) => group.label === "front")!;
    createPathFromParts(brain, [
      { kind: "node", nodeIds: ["wheel"] },
      { kind: "group", label: "Front", nodeIds: ["frame", "fork", "saddle"], groupingQueryId: line.id, groupId: front.id },
    ]);
    const [query] = pathQueries();
    // The stop names the Group on a frozen copy of the live Group by, so it keeps meaning it (R16).
    const copy = useNamedQueryStore.getState().queries.find((entry) => entry.producer.kind === "grouping" && entry.id !== line.id)!;
    expect(query?.producer).toMatchObject({
      source: { kind: "path", stops: [byId(["wheel"]), inGroup(copy.id, front.id)] },
    });
    expect([...evaluateTraversal(brain, [query!]).pathEdgeKeys]).toEqual(["fork-wheel"]);
  });

  it("makes nothing from one node; creates a 0-edge path Query when no route joins the parts", () => {
    expect(canMakePath([{ kind: "node", nodeIds: ["frame"] }])).toBe(false);
    expect(createPathFromParts(brain, [{ kind: "node", nodeIds: ["frame"] }])).toBeNull();
    expect(pathQueries()).toEqual([]);

    const id = createPathFromParts(brain, [
      { kind: "node", nodeIds: ["frame"] },
      { kind: "node", nodeIds: ["bell"] },
    ]);
    expect(id).not.toBeNull();
    expect(pathQueries().map((query) => query.label)).toEqual(["Path: Frame → Bell"]);
  });

  it("runs through the selection's parts in the order they were picked", () => {
    selectNode("wheel", "replace");
    selectNode(["frame", "fork"], "add", { kind: "group", label: "Front" });
    createPathFromSelection(brain);
    expect(pathQueries()[0]).toMatchObject({
      label: "Path: Wheel → Front",
      producer: { source: { kind: "path", stops: [byId(["wheel"]), byId(["frame", "fork"])] } },
    });
  });

  it("P or the Path button: one node starts the gesture, several parts make the Query", () => {
    selectNode("frame", "replace");
    runPathFromSelection(brain);
    expect(useInteractivePathStore.getState().startNodeId).toBe("frame");
    expect(pathQueries()).toEqual([]);

    useInteractivePathStore.getState().deactivate();
    selectNode("wheel", "add");
    runPathFromSelection(brain);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(pathQueries().map((query) => query.label)).toEqual(["Path: Frame → Wheel"]);
  });
});

describe("a path and collapsed Groups (semantra/obsidian-launch/320)", () => {
  afterEach(() => setHost(browserHost));

  const collapsedFront = () => {
    const spec = { keys: [{ kind: "field" as const, field: "side" }] };
    const line = setLiveGrouping(spec);
    const front = groupingMembershipFor(brain, spec).membership.groups.find((group) => group.label === "front")!;
    expect(collapseGroup(line.id, front.id)).not.toBeNull();
    const fold = () => useNamedQueryStore.getState().queries.find((query) => query.id === line.id)!.producer;
    return { line, front, fold };
  };
  const frameToWheel = () =>
    createPathFromParts(brain, [
      { kind: "node", nodeIds: ["frame"] },
      { kind: "node", nodeIds: ["wheel"] },
    ]);

  it("opens a collapsed Group the path runs through, in Obsidian's pane", async () => {
    setHost({ ...browserHost, preferredLayout: "thin" });
    const { fold } = collapsedFront();
    await new Promise((resolve) => setTimeout(resolve, 0));
    frameToWheel();
    await vi.waitFor(() => expect((fold() as { fold?: unknown }).fold ?? null).toBeNull());
  });

  it("leaves the Group collapsed in the web app, which draws a path's notes anyway", async () => {
    const { front, fold } = collapsedFront();
    await new Promise((resolve) => setTimeout(resolve, 0));
    frameToWheel();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((fold() as { fold?: { shut?: string[] } }).fold?.shut).toEqual([front.id]);
  });

  it("ends a waiting path at a Group, leaving it open", async () => {
    setHost({ ...browserHost, preferredLayout: "thin" });
    useInteractivePathStore.getState().activate("wheel");
    const spec = { keys: [{ kind: "field" as const, field: "side" }] };
    const line = setLiveGrouping(spec);
    const front = groupingMembershipFor(brain, spec).membership.groups.find((group) => group.label === "front")!;
    finishPathAtGroup(brain, { name: "Front", memberIds: ["frame", "fork", "saddle"], groupingQueryId: line.id, groupId: front.id });
    expect(pathQueries().map((query) => query.label)).toEqual(["Path: Wheel → Front"]);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
  });
});
