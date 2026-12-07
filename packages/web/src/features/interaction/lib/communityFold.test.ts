// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  canCollapseCommunities,
  canExpandCommunities,
  collapseCommunities,
  communityFoldOf,
  expandCommunities,
} from "./communityFold";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";

/**
 * Collapse and Expand on the Scene under Communities (ticket semantra/supernodes/050): one rung a
 * press, written on the live Grouping line. A ring of 24 triangles, each linked to the next by one
 * link, has two Louvain levels: the 24 triangles, then 12 pairs of them.
 */

/** A graph with `rungs` levels is built by `ring`; the test below checks the count first. */
const ring = (): GraphologyBrain => {
  clearPipelineCache();
  const brain = createGraphologyBrain();
  const triangles = Array.from({ length: 24 }, (_unused, c) => [0, 1, 2].map((n) => `n${c}_${n}`));
  for (const id of triangles.flat()) brain.mutate.addNode(id, { id, label: id, type: "Func", active: true, sourceId: "t", properties: {} });
  let at = 0;
  const link = (a: string, b: string) => {
    brain.mutate.addEdge(`e${at}`, a, b, { id: `e${at}`, source: a, target: b, type: "calls", active: true, sourceId: "t" });
    at += 1;
  };
  for (const members of triangles) {
    for (let i = 0; i < members.length; i += 1) for (let j = i + 1; j < members.length; j += 1) link(members[i]!, members[j]!);
  }
  triangles.forEach((members, c) => link(members[0]!, triangles[(c + 1) % triangles.length]![2]!));
  return brain;
};

let brain: GraphologyBrain;
const queries = () => useNamedQueryStore.getState().queries;
const live = () => liveGroupingLine(queries())!;
const foldOf = () => communityFoldOf(brain, queries());

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  brain = ring();
  useGraphStore.setState({ brain });
});
afterEach(() => useNamedQueryStore.getState().clear());

describe("communityFoldOf", () => {
  it("is null with no Grouping, and when the live Grouping is not Communities alone", () => {
    expect(foldOf()).toBeNull();
    setLiveGrouping({ keys: [{ kind: "field", field: "kind" }] });
    expect(foldOf()).toBeNull();
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }, { kind: "folder" }] });
    expect(foldOf()).toBeNull();
  });

  it("is the live line, the level the Scene is at and how many levels there are", () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    expect(foldOf()).toEqual({ lineId: live().id, layer: 0, rungs: 2 });
  });

  it("is null while the Grouping is switched off", () => {
    const line = setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    useNamedQueryStore.getState().setEnabled(line.id, false);
    expect(foldOf()).toBeNull();
  });

  it("reads the level off a fold the line already carries, and never past the top", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await collapseCommunities(foldOf()!);
    expect(foldOf()!.layer).toBe(1);
    expect(live().producer.fold).toEqual({ layer: 1 });
  });
});

describe("collapseCommunities and expandCommunities: one rung a press", () => {
  beforeEach(() => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
  });

  it("climbs a level at a time to the top and stops there", async () => {
    expect(canCollapseCommunities(foldOf()!)).toBe(true);
    expect(canExpandCommunities(foldOf()!)).toBe(false);
    await collapseCommunities(foldOf()!);
    expect(live().producer.fold).toEqual({ layer: 1 });
    await collapseCommunities(foldOf()!);
    expect(live().producer.fold).toEqual({ layer: 2 });
    expect(canCollapseCommunities(foldOf()!)).toBe(false);
    await collapseCommunities(foldOf()!);
    expect(live().producer.fold).toEqual({ layer: 2 });
  });

  it("opens a level at a time back down to every node, where the line carries no fold at all", async () => {
    await collapseCommunities(foldOf()!);
    await collapseCommunities(foldOf()!);
    await expandCommunities(foldOf()!);
    expect(live().producer.fold).toEqual({ layer: 1 });
    await expandCommunities(foldOf()!);
    expect(live().producer.fold).toBeUndefined();
    expect(canExpandCommunities(foldOf()!)).toBe(false);
    await expandCommunities(foldOf()!);
    expect(live().producer.fold).toBeUndefined();
  });

  it("starts the gesture over: a Group shut or opened on its own is cleared by a press", async () => {
    await collapseCommunities(foldOf()!);
    useNamedQueryStore.getState().upsert({
      ...live(),
      producer: { ...live().producer, fold: { layer: 1, shut: ["louvain:x"], open: ["louvain:y"] } },
    });
    await collapseCommunities(foldOf()!);
    expect(live().producer.fold).toEqual({ layer: 2 });
  });
});
