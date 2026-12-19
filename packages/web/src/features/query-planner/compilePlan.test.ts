import type { Plan } from "@semantra/core/api";
import { describe, expect, it } from "vitest";

import { compilePlan, type PlanCompileContext } from "./compilePlan";

import type { CommandGroup } from "@/entities/query/command/text/queryTextTypes";

const group: CommandGroup = {
  groupingQueryId: "grouping-1",
  groupId: "g-v1",
  name: "v1.0.0",
  memberIds: ["i1", "r1"],
  structural: false,
};

const context: PlanCompileContext = {
  nodes: [
    { id: "r1", label: "v1.0.0", type: "Release", properties: { releaseOrder: 1 } },
    { id: "r2", label: "v1.1.0", type: "Release", properties: { releaseOrder: 2 } },
    { id: "i1", label: "Crash", type: "Issue", properties: { state: "closed", releaseOrder: 1 } },
    { id: "p1", label: "Octo Cat", type: "Person", properties: {} },
  ],
  kinds: ["Release", "Issue", "Person"],
  fields: ["label", "releaseOrder", "state"],
  relations: ["released_in"],
  selectedNodeIds: [],
  groups: [group],
};

const planOf = (steps: Plan["steps"]): Plan => ({ label: "t", explanation: "", steps, unresolved: [], warnings: [], suggestions: [] });

describe("compilePlan", () => {
  it("compiles an effect over a kind and a condition, defaulting the comparison to =", () => {
    const { steps, diagnostics } = compilePlan(
      planOf([
        {
          step: "effect",
          verb: "hide",
          target: { op: "and", of: [{ op: "kind", kind: "issue" }, { op: "where", field: "state", value: "closed" }] },
        },
      ]),
      context
    );
    expect(diagnostics).toEqual([]);
    expect(steps[0]).toMatchObject({
      kind: "commands",
      summary: "Hide Issue nodes that are also state = closed",
      commands: [
        {
          family: "traversal",
          kind: "applyEffect",
          action: "hide",
          source: {
            kind: "and",
            sources: [
              { kind: "byKind", nodeKind: "Issue" },
              { kind: "derive", source: { kind: "all" }, effectors: [{ kind: "filter", attr: "state", op: "=", value: "closed" }] },
            ],
          },
        },
      ],
    });
  });

  it("finds a named node by id or by name, and links one hop out with neighbors", () => {
    const { steps } = compilePlan(
      planOf([
        { step: "effect", verb: "highlight", target: { op: "neighbors", of: [{ op: "entity", label: "octo cat" }] } },
        { step: "effect", verb: "label", target: { op: "entity", id: "p1" } },
      ]),
      context
    );
    expect(steps[0]!.kind === "commands" && steps[0]!.commands[0]).toMatchObject({
      source: { kind: "derive", source: { kind: "byId", ids: ["p1"] }, effectors: [{ kind: "neighbors", depth: 1 }] },
    });
    expect(steps[1]!.summary).toBe('Label "Octo Cat"');
  });

  it("hides and highlights a Group the way its own menu does", () => {
    const { steps } = compilePlan(planOf([{ step: "effect", verb: "hide", target: { op: "group", group: "V1.0.0" } }]), context);
    expect(steps[0]!.kind === "commands" && steps[0]!.commands[0]).toEqual({
      family: "grouping",
      kind: "setMembersEffect",
      id: "grouping-1",
      group: { id: "g-v1", name: "v1.0.0" },
      memberIds: expect.any(Array),
      effect: "hide",
      on: true,
    });
  });

  it("compiles a Grouping, and a Timeline with one Block per value", () => {
    const { steps, diagnostics } = compilePlan(
      planOf([
        { step: "group", keys: [{ by: "field", name: "kind" }, { by: "algorithm", name: "louvain" }] },
        { step: "timeline", title: "Releases", orderBy: "releaseOrder", keys: [{ by: "relation", name: "released_in" }] },
      ]),
      context
    );
    expect(diagnostics).toEqual([]);
    expect(steps[0]!.kind === "commands" && steps[0]!.commands[0]).toEqual({
      family: "grouping",
      kind: "add",
      spec: { keys: [{ kind: "field", field: "kind" }, { kind: "algorithm", algorithm: "louvain" }] },
    });
    expect(steps[1]).toMatchObject({
      kind: "timeline",
      timeline: { title: "Releases", orderBy: "releaseOrder", values: ["1", "2"], bucketed: false },
      commands: [{ family: "grouping", kind: "add", spec: { keys: [{ kind: "relation", relation: "released_in" }] } }],
    });
  });

  it("steps a Timeline over a year of daily notes by month: the planner takes the palette's cap of 12 (ticket 123)", () => {
    const daily = Array.from({ length: 365 }, (_, index) => ({
      id: `d${index}`,
      label: `Day ${index}`,
      type: "Note",
      properties: { created: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10) },
    }));
    const { steps } = compilePlan(planOf([{ step: "timeline", title: "Notes", orderBy: "created" }]), {
      ...context,
      nodes: daily,
      kinds: ["Note"],
      fields: ["created"],
    });
    const timeline = steps[0]!.kind === "timeline" ? steps[0].timeline : null;
    expect(timeline?.values).toHaveLength(12);
    expect(timeline?.labels?.[2]).toBe("Mar 2026");
  });

  it("reads communities, or the algorithm's own name, as the one stored key, and summarises it as communities", () => {
    for (const name of ["communities", "Communities", "louvain"]) {
      const { steps, diagnostics } = compilePlan(planOf([{ step: "group", keys: [{ by: "algorithm", name }] }]), context);
      expect(diagnostics, name).toEqual([]);
      expect(steps[0]!.kind === "commands" && steps[0]!.commands[0], name).toEqual({
        family: "grouping",
        kind: "add",
        spec: { keys: [{ kind: "algorithm", algorithm: "louvain" }] },
      });
      expect(steps[0]!.summary, name).toBe("Group by communities");
    }
  });

  it("says why a step cannot compile, and still compiles the rest", () => {
    const { steps, diagnostics } = compilePlan(
      planOf([
        { step: "effect", verb: "dim", target: { op: "kind", kind: "Commit" } },
        { step: "effect", verb: "dim", target: { op: "selected" } },
        { step: "effect", verb: "hide", target: { op: "group", group: "v9" } },
        { step: "timeline", title: "x", orderBy: "nope" },
        { step: "effect", verb: "dim", target: { op: "not", of: [] } },
        { step: "effect", verb: "dim", target: { op: "all" } },
      ]),
      context
    );
    expect(diagnostics).toEqual([
      { step: 0, message: 'This Scene has no kind named "Commit".' },
      { step: 1, message: "Nothing is selected." },
      { step: 2, message: 'No Group named "v9" is shown.' },
      { step: 3, message: 'This Scene has no field named "nope".' },
      { step: 4, message: '"not" takes one selector.' },
    ]);
    expect(steps.map((step) => step.index)).toEqual([5]);
  });
});
