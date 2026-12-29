// @vitest-environment jsdom
import type { Plan, PlanTurn } from "@semantra/core/api";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestPlanTurn = vi.fn<(...args: unknown[]) => Promise<PlanTurn>>();
vi.mock("@/features/query-planner/planClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/query-planner/planClient")>()),
  requestPlanTurn: (...args: unknown[]) => requestPlanTurn(...args),
}));

const requestAnswer = vi.fn<(...args: unknown[]) => Promise<{ text: string; cited: string[] }>>();
vi.mock("@/features/query-planner/answerClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/query-planner/answerClient")>()),
  requestAnswer: (...args: unknown[]) => requestAnswer(...args),
}));

const claimFrameRequest = vi.fn();
vi.mock("@/features/scene/camera/resultFraming", () => ({
  claimFrameRequest: (...args: unknown[]) => claimFrameRequest(...args),
}));

// The real applyPlan, watched. Nothing here runs or registers a query's result: the app does not
// do that for a plan's pipeline queries either.
type ApplyPlan = typeof import("@/features/query-planner/applyPlan").applyPlan;
const applyPlan = vi.fn(async (...args: Parameters<ApplyPlan>) => {
  const real = await vi.importActual<typeof import("@/features/query-planner/applyPlan")>("@/features/query-planner/applyPlan");
  return real.applyPlan(...args);
});
vi.mock("@/features/query-planner/applyPlan", () => ({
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
vi.mock("@/features/query-planner/readPlannerScene", () => ({
  readPlannerScene: () => ({
    scene: { nodes, edgeTypes: [], datasets: [], groupings: [], queries: [], timelines: [], selected: 0 },
    compileContext: { nodes, kinds: ["Issue"], fields: ["state"], relations: [], selectedNodeIds: [], groups: [], ...pathContext },
  }),
}));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { byKind } from "@/entities/query/model/derivedQuery";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { registerNoteReader } from "@/entities/query/lib/importedConnector/fileNodes";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { AnswerError } from "@/features/query-planner/answerClient";
import { PlannerError } from "@/features/query-planner/planClient";
import { usePlannerStore } from "@/features/query-planner/plannerStore";
import { ServerError } from "@/shared/api/serverError";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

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

const composer = () => screen.getByLabelText("Query composer");

describe("asking the query planner from the palette", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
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
  });

  afterEach(() => {
    cleanup();
    usePlannerStore.getState().cancel();
    useNamedQueryStore.setState({ queries: [] });
  });

  it("offers Ask beside the input, and ⌘↵ shows the plan before anything runs", async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan, continuation: "c" });
    const onClose = vi.fn();
    render(<CommandPaletteContent sourceId="s" query="hide closed issues" setQuery={() => {}} onClose={onClose} />);

    expect(screen.getByRole("button", { name: "Ask in plain words" })).toBeTruthy();
    fireEvent.keyDown(composer(), { key: "Enter", metaKey: true });

    await waitFor(() => expect(screen.getByText("Hide closed issues")).toBeTruthy());
    expect(requestPlanTurn.mock.calls[0]![0]).toMatchObject({ prompt: "hide closed issues" });
    expect(screen.getByText("Hide Issue nodes that are also state = closed")).toBeTruthy();
    expect(screen.getByText("Not in this Scene: milestone 7")).toBeTruthy();
    expect(applyPlan).not.toHaveBeenCalled();

    fireEvent.keyDown(composer(), { key: "Enter" });
    await waitFor(() => expect(applyPlan).toHaveBeenCalledTimes(1));
    expect(applyPlan.mock.calls[0]).toMatchObject(["Hide closed issues", { diagnostics: [] }, { sourceId: "s" }]);
  });

  const runPlan = async () => {
    requestPlanTurn.mockResolvedValue({ kind: "plan", plan: drawPlan, continuation: "c" });
    render(<CommandPaletteContent sourceId="s" query="highlight the issues" setQuery={() => {}} onClose={vi.fn()} />);
    fireEvent.keyDown(composer(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(screen.getByText("Highlight the issues")).toBeTruthy());
    fireEvent.keyDown(composer(), { key: "Enter" });
  };

  it("shows the answer under the reading with one button per cited node, and a click moves the camera", async () => {
    requestAnswer.mockResolvedValue({ text: "Crash [n:i1] blocks Dark mode [n:i2].", cited: ["i1", "i2"] });
    await runPlan();
    await waitFor(() => expect(screen.getByTestId("plan-answer")).toBeTruthy());
    expect(screen.getByText("Highlights every issue.")).toBeTruthy();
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
    requestAnswer.mockResolvedValue({ text: "Through [n:r1].", cited: ["r1"] });
    requestPlanTurn.mockResolvedValue({
      kind: "plan",
      plan: {
        ...drawPlan,
        label: "Path between them",
        steps: [{ step: "path", from: { op: "entity", label: "Crash" }, to: { op: "entity", label: "Dark mode" } }],
      },
      continuation: "c",
    });
    render(<CommandPaletteContent sourceId="s" query="how are they connected" setQuery={() => {}} />);
    fireEvent.keyDown(composer(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(screen.getByText("Path between them")).toBeTruthy());
    fireEvent.keyDown(composer(), { key: "Enter" });

    expect((await screen.findByRole("button", { name: "Release" })).closest("p")!.textContent).toBe("Through Release.");
    expect(requestAnswer.mock.calls[0]![0]).toMatchObject({ nodes: [{ id: "i1" }, { id: "r1", label: "Release" }] });
    useSceneDataSourceStore.setState({ spawnSubgraph });
  });

  it("asks a suggested question when it is clicked", async () => {
    requestPlanTurn.mockResolvedValueOnce({
      kind: "plan",
      plan: { ...plan, steps: [], unresolved: [], explanation: "The graph has no dates.", suggestions: ["Which issues are open?"] },
      continuation: "c",
    });
    render(<CommandPaletteContent sourceId="s" query="when was it fixed" setQuery={() => {}} />);
    fireEvent.keyDown(composer(), { key: "Enter", metaKey: true });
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
    const refused = new ServerError("You have used your 20 free questions this month.", "ASK_LIMIT_REACHED");
    requestPlanTurn.mockRejectedValue(new PlannerError(refused.message, { cause: refused }));
    render(<CommandPaletteContent sourceId="s" query="hide closed issues" setQuery={() => {}} />);
    fireEvent.keyDown(composer(), { key: "Enter", metaKey: true });
    expect(await screen.findByText(/used your 20 free questions/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /I want Pro/ })).toBeTruthy();
  });

  it("says why the model was not used when the plan was made on this device", async () => {
    pathContext = { nodes };
    const refused = new ServerError("Asking in plain words is not set up on this server.", "AUTH_NOT_CONFIGURED");
    requestPlanTurn.mockRejectedValue(new PlannerError(refused.message, { cause: refused }));
    render(<CommandPaletteContent sourceId="s" query="what is around Crash" setQuery={() => {}} />);
    fireEvent.keyDown(composer(), { key: "Enter", metaKey: true });
    expect(
      await screen.findByText(/not set up on this server\. This plan was made on this device/, undefined, { timeout: 6000 })
    ).toBeTruthy();
  }, 10_000);

  it("sends the words of a drawn vault note with the question, and says the answer used them", async () => {
    const undo = registerNoteReader(async ({ path }) => (path === "crash.md" ? "The crash came from the cache." : null));
    useGraphStore.getState().brain.graph.setNodeAttribute("i1", "properties", {
      [IMPORTED_DATASET_PROPERTY]: "d",
      path: "crash.md",
    });
    requestAnswer.mockResolvedValue({ text: "The cache.", cited: [] });
    await runPlan();
    expect(await screen.findByText("Written from passages of 1 note.")).toBeTruthy();
    const sent = (requestAnswer.mock.calls[0]![0] as { nodes: { id: string; text?: string }[] }).nodes;
    expect(sent.map(({ id, text }) => [id, text])).toEqual([["i1", "The crash came from the cache."], ["i2", undefined]]);
    undo();
  });

  it("says why when there is no plan, and Back returns to the list", async () => {
    requestPlanTurn.mockRejectedValue(new PlannerError("Asking in plain words is not set up on this server."));
    render(<CommandPaletteContent sourceId="s" query="hide closed issues" setQuery={() => {}} />);

    fireEvent.mouseDown(screen.getByRole("button", { name: "Ask in plain words" }));
    await waitFor(() => expect(screen.getByText("Asking in plain words is not set up on this server.")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    await waitFor(() => expect(screen.queryByTestId("plan-card")).toBeNull());
  });
});
