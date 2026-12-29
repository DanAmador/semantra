import { describe, expect, it } from "vitest";

import { answerLookup, buildSceneDigest, nameCandidates, type PlannerNode, type PlannerScene } from "./sceneDigest";

const nodes: PlannerNode[] = [
  { id: "r1", label: "v1.0.0", type: "Release", properties: { releaseOrder: 1, publishedAt: "2020-01-02T00:00:00Z", sourceId: "ds" } },
  { id: "r2", label: "v1.1.0", type: "Release", properties: { releaseOrder: 2, publishedAt: "2020-03-04T00:00:00Z" } },
  { id: "i1", label: "Crash on start", type: "Issue", properties: { state: "closed", releaseOrder: 1 } },
  { id: "i2", label: "Dark mode", type: "Issue", properties: { state: "open", releaseOrder: 2 } },
  { id: "i3", label: "Crash on save", type: "Issue", properties: { state: "closed", meta: { nested: true } } },
  { id: "p1", label: "Octo Cat", type: "Person", properties: { draft: false } },
];

const scene: PlannerScene = {
  nodes,
  edgeTypes: ["authored_by", "released_in", "released_in", null],
  datasets: [{ id: "ds", name: "monorepo" }],
  groupings: [],
  queries: [],
  timelines: [],
  selected: 0,
};

describe("buildSceneDigest", () => {
  const digest = buildSceneDigest(scene);
  const field = (name: string) => digest.fields.find((entry) => entry.name === name);

  it("counts kinds and relations, most first", () => {
    expect(digest.kinds[0]).toEqual({ name: "Issue", count: 3 });
    expect(digest.edgeTypes).toEqual([
      { name: "released_in", count: 2 },
      { name: "authored_by", count: 1 },
    ]);
  });

  it("types fields and gives a number's or a date's range and a string's commonest values", () => {
    expect(field("releaseOrder")).toMatchObject({ type: "number", min: "1", max: "2", count: 4, kinds: ["Issue", "Release"] });
    expect(field("publishedAt")).toMatchObject({ type: "date", min: "2020-01-02T00:00:00Z" });
    expect(field("state")).toMatchObject({ type: "string", distinct: 2, top: [{ value: "closed", count: 2 }, { value: "open", count: 1 }] });
    expect(field("draft")?.type).toBe("boolean");
  });

  it("leaves out bookkeeping and nested values, and offers the name as a field", () => {
    expect(field("sourceId")).toBeUndefined();
    expect(field("meta")).toBeUndefined();
    expect(field("label")).toMatchObject({ type: "string", count: 6 });
  });
});

describe("nameCandidates", () => {
  it("finds nodes named by a word of the request, whole names first", () => {
    const found = nameCandidates("highlight pull requests by octo", nodes, { kinds: ["Issue"], fields: [] });
    expect(found).toEqual([{ id: "p1", label: "Octo Cat", kind: "Person" }]);
  });

  it("knows a name said without its dash, and a short word only where it starts one", () => {
    const vault = ["sb-hub", "sb", "usb stick", "hub-graph", "Task list", "ask"].map((label) => ({ id: label, label, type: "tag" }));
    const found = nameCandidates("how is the sb hub connected?", vault, { kinds: [], fields: [] }).map((entry) => entry.id);
    expect(found).toEqual(["sb-hub", "sb", "hub-graph"]);
    expect(nameCandidates("about ask", vault, { kinds: [], fields: [] }).map((entry) => entry.id)).toEqual(["ask"]);
  });

  it("skips words that name a kind or a field", () => {
    expect(nameCandidates("hide closed issues", nodes, { kinds: ["Issue"], fields: ["state"] })).toEqual([]);
  });
});

describe("answerLookup", () => {
  it("finds nodes by part of their name, shortest first, of one kind when asked", () => {
    const result = answerLookup({ id: "a", tool: "find_nodes", text: "crash", kind: "issue", limit: 5 }, nodes);
    expect(result).toEqual({ id: "a", nodes: [
      { id: "i3", label: "Crash on save", kind: "Issue" },
      { id: "i1", label: "Crash on start", kind: "Issue" },
    ] });
  });

  it("counts a field's values", () => {
    expect(answerLookup({ id: "b", tool: "sample_values", field: "state", limit: 1 }, nodes)).toEqual({
      id: "b",
      values: [{ value: "closed", count: 2 }],
    });
  });
});
