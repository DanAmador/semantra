// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fitAllNow, frameSelectionOrFitAll } from "./frameSelectionOrFitAll";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";

vi.mock("@/features/scene/camera/fitCameraToGraph", () => ({
  fitCameraToGraph: vi.fn(() => true),
}));

let brainInstance: ReturnType<typeof createGraphologyBrain>;

beforeEach(() => {
  brainInstance = createGraphologyBrain();
  useGraphStore.setState({ brain: brainInstance });
  brainInstance.mutate.addNode("n1", { id: "n1", label: "n1", type: "Node", active: true });
  brainInstance.mutate.addNode("n2", { id: "n2", label: "n2", type: "Node", active: true });
});

afterEach(() => {
  useSelectionStore.getState().clear();
  vi.mocked(fitCameraToGraph).mockClear();
});

describe("fitAllNow", () => {
  it("calls fitCameraToGraph forced, immediately", () => {
    fitAllNow();
    expect(fitCameraToGraph).toHaveBeenCalledWith(undefined, { force: true });
  });
});

describe("frameSelectionOrFitAll", () => {
  it("fits the whole graph when nothing is selected", () => {
    const event = new KeyboardEvent("keydown", { key: "f" });
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");

    frameSelectionOrFitAll(event);

    expect(fitCameraToGraph).toHaveBeenCalledWith(undefined, { force: true });
    expect(dispatchSpy).not.toHaveBeenCalled();
    dispatchSpy.mockRestore();
  });

  it("dispatches a cameraFocus intent over the selected node ids", () => {
    useSelectionStore.getState().applyNodes(new Set(["n1", "n2"]));
    const event = new KeyboardEvent("keydown", { key: "f" });
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");

    frameSelectionOrFitAll(event);

    expect(fitCameraToGraph).not.toHaveBeenCalled();
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const [, intent] = dispatchSpy.mock.calls[0]!;
    expect(intent).toMatchObject({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "nodes", ids: ["n1", "n2"] },
    });
    dispatchSpy.mockRestore();
  });

  // Fix round 2, test 1 (replaces round-0 K1.1's literal wording): select 2,
  // hide 1 - the RAW selection keeps both (the new ruling: a hidden node
  // stays selected, only a dropped one is pruned), but F must frame only the
  // one still active in the graph.
  it("frames only the still-active node once its sibling is hidden, though both stay selected", () => {
    useSelectionStore.getState().applyNodes(new Set(["n1", "n2"]), "replace");

    brainInstance.mutate.updateNode("n2", { active: false }); // Hide, or a Block that doesn't include it

    // The raw store never dropped it: F/P/H act on the active selector, not this.
    expect([...useSelectionStore.getState().nodes].sort()).toEqual(["n1", "n2"]);

    const event = new KeyboardEvent("keydown", { key: "f" });
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");

    frameSelectionOrFitAll(event);

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const [, intent] = dispatchSpy.mock.calls[0]!;
    expect(intent).toMatchObject({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "nodes", ids: ["n1"] },
    });
    dispatchSpy.mockRestore();
  });

  // Fix round 2, test 2: unhiding brings it back into F's frame too, with no
  // re-selection needed - it was never dropped from `selectionStore.nodes`.
  it("frames both again once the hidden one is unhidden", () => {
    useSelectionStore.getState().applyNodes(new Set(["n1", "n2"]), "replace");
    brainInstance.mutate.updateNode("n2", { active: false });

    brainInstance.mutate.updateNode("n2", { active: true }); // unhide

    const event = new KeyboardEvent("keydown", { key: "f" });
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");

    frameSelectionOrFitAll(event);

    const [, intent] = dispatchSpy.mock.calls[0]!;
    expect(intent).toMatchObject({
      target: { type: "nodes", ids: expect.arrayContaining(["n1", "n2"]) },
    });
    expect((intent as { target: { ids: string[] } }).target.ids).toHaveLength(2);
    dispatchSpy.mockRestore();
  });
});
