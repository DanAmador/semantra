// @vitest-environment jsdom
import type { AnswerRequest, Plan, PlanTurn } from "@semantra/core/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestPlanTurn = vi.fn<() => Promise<PlanTurn>>();
vi.mock("./planClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./planClient")>()),
  requestPlanTurn: () => requestPlanTurn(),
}));

const requestAnswer = vi.fn<(request: AnswerRequest) => Promise<{ text: string; cited: string[]; followUps: string[] }>>();
vi.mock("./answerClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./answerClient")>()),
  requestAnswer: (request: AnswerRequest) => requestAnswer(request),
}));

import { usePlannerStore } from "./plannerStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/** What the answer is written from: the nodes a plan left on screen, never the ones it took off. */

const context = { knownKinds: ["Theorem", "Area"], selectedNodeIds: [] } as unknown as QueryTextContext;

const draw = (theorems: number, areas: number) => {
  const brain = createGraphologyBrain();
  for (let at = 0; at < theorems; at += 1) {
    brain.mutate.addNode(`t${at}`, { id: `t${at}`, label: `Theorem ${at}`, type: "Theorem", active: true });
  }
  for (let at = 0; at < areas; at += 1) {
    brain.mutate.addNode(`a${at}`, { id: `a${at}`, label: `Area ${at}`, type: "Area", active: true });
  }
  useGraphStore.setState({ brain });
  return brain;
};

const ask = async (steps: Plan["steps"]): Promise<void> => {
  const plan: Plan = { label: "A plan", explanation: "", steps, unresolved: [], warnings: [], suggestions: [] };
  requestPlanTurn.mockResolvedValue({ kind: "plan", plan, continuation: "c" });
  await usePlannerStore.getState().ask("which areas?", context);
};

const run = async (steps: Plan["steps"]): Promise<AnswerRequest> => {
  await ask(steps);
  expect(requestAnswer).toHaveBeenCalledTimes(1);
  return requestAnswer.mock.calls[0]![0];
};

describe("what the answer is written from", () => {
  beforeEach(() => {
    usePlannerStore.getState().clear();
    useNamedQueryStore.setState({ queries: [] });
    requestAnswer.mockReset().mockResolvedValue({ text: "ok", cited: [], followUps: [] });
  });

  it("sends only what is still shown after 'hide everything except the Areas'", async () => {
    draw(4, 3);
    const request = await run([
      { step: "effect", verb: "hide", target: { op: "not", of: [{ op: "kind", kind: "Area" }] } },
      { step: "effect", verb: "label", target: { op: "kind", kind: "Area" } },
    ]);
    expect(request.nodes.map((node) => node.id).sort()).toEqual(["a0", "a1", "a2"]);
    expect(request.matched).toBe(3);
  });

  it("leaves out of a highlight what another step hides", async () => {
    draw(2, 2);
    const request = await run([
      { step: "effect", verb: "highlight", target: { op: "all" } },
      { step: "effect", verb: "hide", target: { op: "kind", kind: "Theorem" } },
    ]);
    expect(request.nodes.map((node) => node.id).sort()).toEqual(["a0", "a1"]);
  });

  it("still answers about nodes an earlier plan hides, and brings them back when asked", async () => {
    draw(2, 2);
    // A hide alone is its own answer: nothing is written, and it outlives the next question.
    await ask([{ step: "effect", verb: "hide", target: { op: "kind", kind: "Theorem" } }]);
    expect(requestAnswer).not.toHaveBeenCalled();
    const request = await run([{ step: "effect", verb: "highlight", target: { op: "kind", kind: "Theorem" } }]);
    expect(request.nodes.map((node) => node.id).sort()).toEqual(["t0", "t1"]);
    const turn = () => usePlannerStore.getState().turns.at(-1)!;
    expect(turn()).toMatchObject({ covered: { count: 2 }, answer: { status: "done" } });

    await usePlannerStore.getState().uncover(turn().id);
    const hide = useNamedQueryStore.getState().queries.find((query) => query.action === "hide");
    expect(hide?.enabled).toBe(false);
    expect(turn().covered).toBeUndefined();
  });

  it("sends the 60 most linked of 100 matches, and says there were 100", async () => {
    const brain = draw(100, 1);
    for (let at = 40; at < 100; at += 1) {
      brain.mutate.addEdge(`e${at}`, `t${at}`, "a0", { id: `e${at}`, source: `t${at}`, target: "a0", type: "part of", active: true });
    }
    const request = await run([{ step: "effect", verb: "highlight", target: { op: "kind", kind: "Theorem" } }]);
    expect(request.nodes).toHaveLength(60);
    expect(request.nodes.every((node) => Number(node.id.slice(1)) >= 40)).toBe(true);
    expect(request.matched).toBe(100);
  });
});
