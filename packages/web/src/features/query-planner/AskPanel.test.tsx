// @vitest-environment jsdom
import type { Plan, PlanTurn } from "@semantra/core/api";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestPlanTurn = vi.fn<(...args: unknown[]) => Promise<PlanTurn>>();
vi.mock("./planClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./planClient")>()),
  requestPlanTurn: (...args: unknown[]) => requestPlanTurn(...args),
}));

const requestAnswer = vi.fn<(...args: unknown[]) => Promise<{ text: string; cited: string[]; followUps: string[] }>>();
vi.mock("./answerClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./answerClient")>()),
  requestAnswer: (...args: unknown[]) => requestAnswer(...args),
}));

const claimFrameRequest = vi.fn();
vi.mock("@/features/scene/camera/resultFraming", () => ({
  claimFrameRequest: (...args: unknown[]) => claimFrameRequest(...args),
}));

// The real applyPlan, watched. Nothing here runs or registers a query's result: the app does not
// do that for a plan's pipeline queries either.
type ApplyPlan = typeof import("./applyPlan").applyPlan;
const applyPlan = vi.fn(async (...args: Parameters<ApplyPlan>) => {
  const real = await vi.importActual<typeof import("./applyPlan")>("./applyPlan");
  return real.applyPlan(...args);
});
vi.mock("./applyPlan", () => ({
  applyPlan: (...args: Parameters<ApplyPlan>) => applyPlan(...args),
}));

// The network edge of a remote query: what a source answers.
const executeRemoteQuery = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock("@/entities/query/lib/remoteQueryExecutor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/remoteQueryExecutor")>()),
  executeRemoteQuery: (...args: unknown[]) => executeRemoteQuery(...args),
}));

const nodes = [
  { id: "i1", label: "Crash", type: "Issue", properties: { state: "closed" } },
  { id: "i2", label: "Dark mode", type: "Issue", properties: { state: "open" } },
];
let pathContext: Record<string, unknown> = {};
vi.mock("./readPlannerScene", () => ({
  readPlannerScene: () => ({
    scene: { nodes, edgeTypes: [], datasets: [], groupings: [], queries: [], timelines: [], selected: 0 },
    compileContext: { nodes, kinds: ["Issue"], fields: ["state"], relations: [], selectedNodeIds: [], groups: [], ...pathContext },
  }),
}));

let session: { user: { id: string } } | null = null;
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session }) }));

import { AnswerError } from "./answerClient";
import { AskPanel } from "./AskPanel";
import { PlannerError } from "./planClient";
import { usePlannerStore } from "./plannerStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { registerNoteReader } from "@/entities/query/lib/importedConnector/fileNodes";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { byKind } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { ServerError } from "@/shared/api/serverError";

const plan: Plan = {
  label: "Hide closed issues",
  explanation: "Hides every issue that is closed.",
  steps: [
    {
      step: "effect",
      verb: "hide",
      target: { op: "and", of: [{ op: "kind", kind: "Issue" }, { op: "where", field: "state", value: "closed" }] },
    },
  ],
  unresolved: ["milestone 7"],
  warnings: [],
  suggestions: [],
};

/** A plan whose one effect draws both issues. */
const drawPlan: Plan = {
  ...plan,
  label: "Highlight the issues",
  explanation: "Highlights every issue.",
  steps: [{ step: "effect", verb: "highlight", target: { op: "kind", kind: "Issue" } }],
  unresolved: [],
};

const ask = async (question: string) => {
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: question } });
  fireEvent.keyDown(box, { key: "Enter" });
};

describe("the Ask Panel", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    localStorage.clear();
    useNamedQueryStore.setState({
      queries: [{ id: "q", handle: "q", producer: { kind: "pipeline", source: byKind("Issue"), effectors: [] } }],
    });
    requestPlanTurn.mockReset();
    applyPlan.mockClear();
    requestAnswer.mockReset();
    claimFrameRequest.mockClear();
    executeRemoteQuery.mockReset();
    pathContext = {};
    const brain = createGraphologyBrain();
    brain.mutate.addNode("i1", { id: "i1", label: "Crash", type: "Issue", active: true });
    brain.mutate.addNode("i2", { id: "i2", label: "Dark mode", type: "Issue", active: true });
    brain.mutate.addEdge("e1", "i1", "i2", { id: "e1", source: "i1", target: "i2", type: "blocks", active: true });
    useGraphStore.setState({ brain });
    queryResultRegistry.clear();
    useSceneDataSourceStore.setState({ attachedSources: new Map([["s", { sourceId: "s", name: "S" }]]) as never });
  });

  afterEach(() => {
    cleanup();
    usePlannerStore.getState().clear();
    useNamedQueryStore.setState({ queries: [] });
  });

  it("plans and runs at one Enter, and says what it did and what it could not find", async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan, continuation: "c" });
    render(<AskPanel />);
    await ask("hide closed issues");
    expect(await screen.findByText("Hide Issue nodes that are also state = closed.")).toBeTruthy();
    expect(requestPlanTurn.mock.calls[0]![0]).toMatchObject({ prompt: "hide closed issues" });
    expect(applyPlan.mock.calls[0]).toMatchObject(["Hide closed issues", { diagnostics: [] }, { sourceId: "s" }]);
    expect(screen.getByText("Not in this Scene: milestone 7")).toBeTruthy();
    // A hide is its own answer: no words are asked for, and it is not switched off by the next question.
    expect(requestAnswer).not.toHaveBeenCalled();
  });

  it("asks the question by itself once someone signed in in the other tab, in the same turn's place", async () => {
    session = null;
    const signedOut = new PlannerError("Sign in to ask.", { cause: new ServerError("Sign in to ask.", "UNAUTHENTICATED") });
    requestPlanTurn.mockRejectedValueOnce(signedOut).mockResolvedValue({ kind: "plan", plan, continuation: "c" });
    const { rerender } = render(<AskPanel />);
    await ask("hide closed issues");
    expect(await screen.findByRole("link", { name: "Sign in to ask" })).toBeTruthy();
    session = { user: { id: "u1" } };
    rerender(<AskPanel />);
    await act(async () => {
      usePlannerStore.setState((state) => ({ turns: [...state.turns] }));
    });
    expect(await screen.findByText("Hide Issue nodes that are also state = closed.")).toBeTruthy();
    expect(requestPlanTurn).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId("ask-turn")).toHaveLength(1);
    session = null;
  });

  it("asks a follow-up knowing what was said, and lights one answer at a time", async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan: drawPlan, continuation: "c" });
    requestAnswer.mockResolvedValueOnce({ text: "Crash [n:i1] is first.", cited: ["i1"], followUps: ["Who fixed it?"] });
    render(<AskPanel />);
    await ask("highlight the issues");
    const next = await screen.findByRole("button", { name: "Who fixed it?" });

    requestAnswer.mockResolvedValueOnce({ text: "Nobody yet.", cited: [], followUps: [] });
    fireEvent.click(next);
    await screen.findByText("Nobody yet.");
    const history = [{ question: "highlight the issues", answer: "Crash is first.", nodes: [{ id: "i1", label: "Crash" }] }];
    expect(requestPlanTurn.mock.calls[1]![0]).toMatchObject({ prompt: "Who fixed it?", history });
    expect(requestAnswer.mock.calls[1]![0]).toMatchObject({ history });

    const enabled = () => useNamedQueryStore.getState().queries.filter((query) => query.action === "highlight").map((query) => query.enabled !== false);
    expect(enabled()).toEqual([false, true]);
    fireEvent.click(screen.getByRole("button", { name: "Show this one again" }));
    await waitFor(() => expect(enabled()).toEqual([true, false]));
  });

  it("a question from the palette waits in the box until the first one was sent by hand", async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan: { ...plan, steps: [] }, continuation: "c" });
    const { unmount } = render(<AskPanel />);
    act(() => usePlannerStore.getState().propose("hide closed issues"));
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("hide closed issues");
    expect(requestPlanTurn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(requestPlanTurn).toHaveBeenCalledTimes(1));
    unmount();

    usePlannerStore.getState().propose("and the open ones?");
    render(<AskPanel />);
    await waitFor(() => expect(requestPlanTurn).toHaveBeenCalledTimes(2));
  });

  it("New conversation forgets what was said", async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan: { ...plan, steps: [], explanation: "No dates here." }, continuation: "c" });
    render(<AskPanel />);
    await ask("when?");
    await screen.findByText("No dates here.");
    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    expect(screen.queryByText("No dates here.")).toBeNull();
    await ask("when?");
    await waitFor(() => expect(requestPlanTurn).toHaveBeenCalledTimes(2));
    expect(requestPlanTurn.mock.calls[1]![0]).not.toHaveProperty("history");
  });

  const runPlan = async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan: drawPlan, continuation: "c" });
    render(<AskPanel />);
    await ask("highlight the issues");
  };

  it("shows the answer under the reading with one button per cited node, and a click moves the camera", async () => {
    requestAnswer.mockResolvedValue({ text: "Crash [n:i1] blocks Dark mode [n:i2].", cited: ["i1", "i2"], followUps: [] });
    await runPlan();
    await waitFor(() => expect(screen.getByTestId("plan-answer")).toBeTruthy());
    // The plan's own query drew them, and it has no registry record to read.
    const { queryIds } = await applyPlan.mock.results[0]!.value;
    expect(queryIds).toHaveLength(1);
    expect(queryResultRegistry.get(`named:${queryIds[0]}`)).toBeUndefined();
    expect(requestAnswer.mock.calls[0]![0]).toMatchObject({
      question: "highlight the issues",
      nodes: [{ id: "i1", label: "Crash", kind: "Issue" }, { id: "i2" }],
      links: [{ source: "i1", target: "i2", relation: "blocks" }],
    });
    const answer = screen.getByTestId("plan-answer");
    expect(answer.textContent).toBe("Crash blocks Dark mode.");
    const buttons = answer.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]!);
    expect(claimFrameRequest).toHaveBeenCalledWith(["i2"]);
  });

  it("answers from what a source fetched when the plan's path is found there", async () => {
    pathContext = { sceneRoute: () => false, pathHost: { connector: { id: "wikidata" }, sourceId: "s", sourceName: "Wikidata" } };
    const fetched = { nodes: [{ id: "i1", label: "Crash" }, { id: "r1", label: "Release" }], edges: [] };
    executeRemoteQuery.mockResolvedValue({ inSceneIds: new Set(["i1"]), materializableIds: new Set(["r1"]), payload: fetched });
    const spawnSubgraph = useSceneDataSourceStore.getState().spawnSubgraph;
    useSceneDataSourceStore.setState({
      spawnSubgraph: async () => {
        useGraphStore.getState().brain.mutate.addNode("r1", { id: "r1", label: "Release", type: "Release", active: true });
      },
    });
    requestAnswer.mockResolvedValue({ text: "Through [n:r1].", cited: ["r1"], followUps: [] });
    requestPlanTurn.mockResolvedValue({
      kind: "plan",
      plan: {
        ...drawPlan,
        label: "Path between them",
        steps: [{ step: "path", from: { op: "entity", label: "Crash" }, to: { op: "entity", label: "Dark mode" } }],
      },
      continuation: "c",
    });
    render(<AskPanel />);
    await ask("how are they connected");

    expect((await screen.findByRole("button", { name: "Release" })).closest("p")!.textContent).toBe("Through Release.");
    expect(requestAnswer.mock.calls[0]![0]).toMatchObject({ nodes: [{ id: "i1" }, { id: "r1", label: "Release" }] });
    useSceneDataSourceStore.setState({ spawnSubgraph });
  });

  it("scrolls a finished answer to its start, and stays at the end while it is being written", async () => {
    const scrolled: [string | null, unknown][] = [];
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, options) {
      scrolled.push([this.querySelector("[data-testid=ask-turn]")?.getAttribute("aria-label") ?? null, options]);
    };
    try {
      let write: (answer: { text: string; cited: string[]; followUps: string[] }) => void = () => {};
      requestPlanTurn.mockResolvedValue({ kind: "plan", plan: drawPlan, continuation: "c" });
      requestAnswer.mockReturnValue(new Promise((resolve) => (write = resolve)));
      render(<AskPanel />);
      await ask("Which issues are there?");
      await screen.findByText(/Writing the answer/);
      expect(scrolled.at(-1)).toEqual([null, { block: "end" }]);

      await act(async () => write({ text: "First line.\nLast line.", cited: [], followUps: [] }));
      expect((await screen.findByTestId("plan-answer")).textContent).toContain("First line.");
      expect(scrolled.at(-1)).toEqual(["Which issues are there?", { block: "start" }]);
    } finally {
      Element.prototype.scrollIntoView = real;
    }
  });

  it("asks a suggested question when it is clicked", async () => {
    requestPlanTurn.mockResolvedValueOnce({
      kind: "plan",
      plan: { ...plan, steps: [], unresolved: [], explanation: "The graph has no dates.", suggestions: ["Which issues are open?"] },
      continuation: "c",
    });
    render(<AskPanel />);
    await ask("when was it fixed");
    const suggestion = await screen.findByRole("button", { name: "Which issues are open?" });
    requestPlanTurn.mockResolvedValueOnce({ kind: "plan", plan, continuation: "d" });
    fireEvent.click(suggestion);
    await waitFor(() => expect(requestPlanTurn).toHaveBeenCalledTimes(2));
    expect(requestPlanTurn.mock.calls[1]![0]).toMatchObject({ prompt: "Which issues are open?" });
  });

  it("keeps the plan applied and shows one line when the answer fails", async () => {
    requestAnswer.mockRejectedValue(new AnswerError("Written answers are not on this plan."));
    await runPlan();
    await waitFor(() => expect(screen.getByText(/Written answers are not on this plan\./)).toBeTruthy());
    expect(applyPlan).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("plan-answer")).toBeNull();
  });

  it("offers Pro once the free questions are used up", async () => {
    const refused = new ServerError("You have used up this month's free questions.", "ASK_LIMIT_REACHED");
    requestPlanTurn.mockRejectedValue(new PlannerError(refused.message, { cause: refused }));
    render(<AskPanel />);
    await ask("hide closed issues");
    expect(await screen.findByText(/used up this month/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /I want Pro/ })).toBeTruthy();
  });

  it("says why the model was not used when the plan was made on this device", async () => {
    pathContext = { nodes };
    const refused = new ServerError("Asking in plain words is not set up on this server.", "AUTH_NOT_CONFIGURED");
    requestPlanTurn.mockRejectedValue(new PlannerError(refused.message, { cause: refused }));
    render(<AskPanel />);
    await ask("what is around Crash");
    expect(
      await screen.findByText(/not set up on this server\. This was worked out on this device/, undefined, { timeout: 6000 })
    ).toBeTruthy();
  }, 10_000);

  it("sends the words of a drawn vault note with the question, and says the answer used them", async () => {
    const undo = registerNoteReader(async ({ path }) => (path === "crash.md" ? "The crash came from the cache." : null));
    useGraphStore.getState().brain.graph.setNodeAttribute("i1", "properties", {
      [IMPORTED_DATASET_PROPERTY]: "d",
      path: "crash.md",
    });
    requestAnswer.mockResolvedValue({ text: "The cache.", cited: [], followUps: [] });
    await runPlan();
    expect(await screen.findByText("Written from passages of 1 note.")).toBeTruthy();
    const sent = (requestAnswer.mock.calls[0]![0] as { nodes: { id: string; text?: string }[] }).nodes;
    expect(sent.map(({ id, text }) => [id, text])).toEqual([["i1", "The crash came from the cache."], ["i2", undefined]]);
    undo();
  });

  it("says why when there is no plan, and offers to try again", async () => {
    requestPlanTurn.mockRejectedValueOnce(new PlannerError("Planning took too long. Try a shorter request."));
    render(<AskPanel />);
    await ask("hide closed issues");
    await screen.findByText(/Planning took too long/);
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan, continuation: "c" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(applyPlan).toHaveBeenCalledTimes(1));
  });
});
