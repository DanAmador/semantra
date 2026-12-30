// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const applyPlan = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("@/features/query-planner/applyPlan", () => ({ applyPlan: (...args: unknown[]) => applyPlan(...args) }));
vi.mock("@/features/query-planner/askOffered", () => ({ askOffered: false }));

import { CommandPaletteContent } from "./CommandPalette";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const onClose = vi.fn();
const Harness = () => {
  const [query, setQuery] = useState("");
  return <CommandPaletteContent sourceId="s" query={query} setQuery={setQuery} onClose={onClose} autocompleteSettleMs={150} />;
};
const field = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;
const typeAndEnter = (text: string) => {
  render(<Harness />);
  act(() => field().focus());
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.keyDown(field(), { key: "Enter" });
};

describe("Enter on a question before the list has caught up, where there is no Ask", () => {
  beforeEach(() => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("lisbon", { id: "lisbon", label: "Lisbon", type: "note" });
    brain.mutate.addNode("kyoto", { id: "kyoto", label: "Kyoto", type: "note" });
    brain.mutate.addEdge("l-k", "lisbon", "kyoto", { id: "l-k", source: "lisbon", target: "kyoto", type: "links", active: true });
    useGraphStore.setState({ brain });
    applyPlan.mockClear();
    onClose.mockClear();
  });
  afterEach(cleanup);

  it("draws the answer, not the first note it names", async () => {
    typeAndEnter("how is Lisbon connected to Kyoto");
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(applyPlan).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(applyPlan.mock.calls[0]?.[0]).toMatch(/Lisbon.*Kyoto/);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps a question it has nothing for", async () => {
    typeAndEnter("why did the oven crash");
    await screen.findByText(/No matches/);
    await act(() => new Promise((done) => setTimeout(done, 300)));
    expect(field().value).toBe("why did the oven crash");
    expect(onClose).not.toHaveBeenCalled();
    expect(applyPlan).not.toHaveBeenCalled();
  });

  it("lets go of the Enter when the text changes after it", async () => {
    typeAndEnter("how is Lisbon connected to Kyoto");
    fireEvent.change(field(), { target: { value: "how is Lisbon connected to Kyoto now" } });
    await act(() => new Promise((done) => setTimeout(done, 500)));
    expect(applyPlan).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
