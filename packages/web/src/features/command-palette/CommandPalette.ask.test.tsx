// @vitest-environment jsdom
import type { Plan, PlanTurn } from "@semantra/core/api";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestPlanTurn = vi.fn<(...args: unknown[]) => Promise<PlanTurn>>();
vi.mock("@/features/query-planner/planClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/query-planner/planClient")>()),
  requestPlanTurn: (...args: unknown[]) => requestPlanTurn(...args),
}));

const applyPlan = vi.fn(async () => ({ queries: 1, timelines: 0 }));
vi.mock("@/features/query-planner/applyPlan", () => ({
  applyPlan: (...args: unknown[]) => applyPlan(...(args as [])),
}));

const nodes = [
  { id: "i1", label: "Crash", type: "Issue", properties: { state: "closed" } },
  { id: "i2", label: "Dark mode", type: "Issue", properties: { state: "open" } },
];
vi.mock("@/features/query-planner/readPlannerScene", () => ({
  readPlannerScene: () => ({
    scene: { nodes, edgeTypes: [], datasets: [], groupings: [], queries: [], timelines: [], selected: 0 },
    compileContext: { nodes, kinds: ["Issue"], fields: ["state"], relations: [], selectedNodeIds: [], groups: [] },
  }),
}));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { byKind } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { PlannerError } from "@/features/query-planner/planClient";
import { usePlannerStore } from "@/features/query-planner/plannerStore";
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
    await waitFor(() => expect(onClose).toHaveBeenCalled());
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
