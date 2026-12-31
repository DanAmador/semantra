// @vitest-environment jsdom
import type { AnswerRequest, Plan, PlanTurn } from "@semantra/core/api";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const claimFrameRequest = vi.fn();
vi.mock("@/features/scene/camera/resultFraming", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/scene/camera/resultFraming")>()),
  claimFrameRequest: (...args: unknown[]) => claimFrameRequest(...args),
}));

import { usePlannerStore } from "./plannerStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";
import { AttributeAccumulator } from "@/features/scene/graph/view/Graph/Coordinator/AttributeAccumulator";
import { useLabelVisualSync } from "@/features/scene/graph/view/Graph/Coordinator/useLabelVisualSync";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useLabelStore } from "@/shared/store/labelStore";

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

describe("a ranked answer on the graph", () => {
  /** Each theorem has one link fewer than the one before it: t0 first, t1 second. */
  const FIVE: Plan["steps"] = [{ step: "rank", rankBy: "linked", kind: "Theorem", limit: 5 }];
  const names = ["1. Theorem 0", "2. Theorem 1", "3. Theorem 2", "4. Theorem 3", "5. Theorem 4"];

  /** The labels the Scene draws now: the queries through the real derivation and the real reconciler. */
  const labelsDrawn = async (): Promise<string[]> => {
    const { queries } = useNamedQueryStore.getState();
    const { brain } = useGraphStore.getState();
    const { labeledNodeIds } = evaluateTraversal(brain, selectActionBindings(queries), queries);
    await act(async () => useLabelStore.getState().setDerivationLabelNodeIds(labeledNodeIds));
    return [...useLabelStore.getState().labels.values()].map((entry) => entry.label).sort();
  };

  beforeEach(() => {
    usePlannerStore.getState().clear();
    useNamedQueryStore.setState({ queries: [] });
    requestAnswer.mockReset().mockResolvedValue({ text: "ok", cited: [], followUps: [] });
    claimFrameRequest.mockClear();
    const brain = draw(7, 6);
    for (let theorem = 0; theorem < 6; theorem += 1) {
      for (let area = theorem; area < 6; area += 1) {
        const id = `t${theorem}-a${area}`;
        brain.mutate.addEdge(id, `t${theorem}`, `a${area}`, { id, source: `t${theorem}`, target: `a${area}`, type: "in", active: true });
      }
    }
    renderHook(() => useLabelVisualSync({ accumulatorRef: { current: new AttributeAccumulator() }, brain }));
  });
  afterEach(() => {
    cleanup();
    useLabelStore.getState().clear();
    useLabelStore.getState().setDerivationLabelNodeIds(new Set());
  });

  it("turns on five labels that read 1 to 5, in the answer's order", async () => {
    await ask(FIVE);
    expect(usePlannerStore.getState().turns.at(-1)!.ranked!.rows.map((row) => row.id)).toEqual(["t0", "t1", "t2", "t3", "t4"]);
    expect(await labelsDrawn()).toEqual(names);
  });

  it("names the newest answer alone, also when an older one is lit again", async () => {
    await ask(FIVE);
    await ask([{ step: "rank", rankBy: "linked", kind: "Area", limit: 1 }]);
    expect(await labelsDrawn()).toEqual(["1. Area 5"]);
    const [older, newer] = usePlannerStore.getState().turns;
    await usePlannerStore.getState().light(older!.id);
    expect(await labelsDrawn()).toEqual([]);
    await usePlannerStore.getState().light(newer!.id);
    expect(await labelsDrawn()).toEqual(["1. Area 5"]);
  });

  it("frames the listed nodes, unless the person moved the camera since asking", async () => {
    await ask(FIVE);
    expect(claimFrameRequest).toHaveBeenCalledExactlyOnceWith(["t0", "t1", "t2", "t3", "t4"]);
    claimFrameRequest.mockClear();
    const asked = ask(FIVE);
    useCameraControlsStore.getState().bumpCameraMoveGeneration();
    await asked;
    expect(claimFrameRequest).not.toHaveBeenCalled();
    expect(await labelsDrawn()).toEqual(names);
  });
});
