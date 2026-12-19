import type { Plan, PlanRequest, PlanTurn } from "@semantra/core/api";
import { describe, expect, it, vi } from "vitest";

import type { PlanCompileContext } from "./compilePlan";
import { runPlanner } from "./runPlanner";
import type { PlannerScene } from "./sceneDigest";

const nodes = [
  { id: "i1", label: "Crash", type: "Issue", properties: { state: "closed" } },
  { id: "p1", label: "Octo Cat", type: "Person", properties: {} },
];
const scene: PlannerScene = { nodes, edgeTypes: [], datasets: [], groupings: [], queries: [], timelines: [], selected: 0 };
const compileContext: PlanCompileContext = {
  nodes,
  kinds: ["Issue", "Person"],
  fields: ["state"],
  relations: [],
  selectedNodeIds: [],
  groups: [],
};

type Turn = (request: PlanRequest) => Promise<PlanTurn>;

const plan = (kind: string): Plan => ({
  label: "Hide",
  explanation: "",
  steps: [{ step: "effect", verb: "hide", target: { op: "kind", kind } }],
  unresolved: [],
  warnings: [],
  suggestions: [],
});

describe("runPlanner", () => {
  it("sends the digest and the nodes the request names, then compiles the plan", async () => {
    const requestTurn = vi.fn<Turn>(async () => ({ kind: "plan", plan: plan("Issue"), continuation: "c" }));
    const outcome = await runPlanner("hide what octo touched", { requestTurn, scene, compileContext });
    const first = requestTurn.mock.calls[0]![0];
    expect(first.prompt).toBe("hide what octo touched");
    expect(first.candidates).toEqual([{ id: "p1", label: "Octo Cat", kind: "Person" }]);
    expect(first.digest.kinds.map((kind) => kind.name)).toEqual(["Issue", "Person"]);
    expect(outcome.compiled.diagnostics).toEqual([]);
  });

  it("answers lookups from the graph and reports what it is doing", async () => {
    const turns: PlanTurn[] = [
      { kind: "lookup", continuation: "c1", status: 'Looking up "crash"', requests: [{ id: "l1", tool: "find_nodes", text: "crash", limit: 5 }] },
      { kind: "plan", plan: plan("Issue"), continuation: "c2" },
    ];
    const requestTurn = vi.fn<Turn>(async () => turns.shift()!);
    const onStatus = vi.fn();
    await runPlanner("hide the crash", { requestTurn, scene, compileContext, onStatus });
    expect(requestTurn.mock.calls[1]![0]).toMatchObject({
      continuation: "c1",
      lookups: [{ id: "l1", nodes: [{ id: "i1", label: "Crash", kind: "Issue" }] }],
    });
    expect(onStatus).toHaveBeenCalledWith('Looking up "crash"');
  });

  it("asks once for a repair when a step does not compile", async () => {
    const turns: PlanTurn[] = [
      { kind: "plan", plan: plan("Commit"), continuation: "c1" },
      { kind: "plan", plan: plan("Issue"), continuation: "c2" },
    ];
    const requestTurn = vi.fn<Turn>(async () => turns.shift()!);
    const outcome = await runPlanner("hide commits", { requestTurn, scene, compileContext });
    expect(requestTurn.mock.calls[1]![0]).toMatchObject({
      continuation: "c1",
      diagnostics: [{ step: 0, message: 'This Scene has no kind named "Commit".' }],
    });
    expect(outcome.compiled.diagnostics).toEqual([]);
  });

  it("keeps the first plan and its diagnostics when the repair fails", async () => {
    const requestTurn = vi
      .fn<Turn>()
      .mockResolvedValueOnce({ kind: "plan", plan: plan("Commit"), continuation: "c1" })
      .mockRejectedValueOnce(new Error("Could not make a plan that fits this Scene."));
    const outcome = await runPlanner("hide commits", { requestTurn, scene, compileContext });
    expect(outcome.compiled.diagnostics).toHaveLength(1);
  });
});
