// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { WalkHint } from "./WalkHint";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useDirectedWalkStore } from "@/features/interaction/lib/walkSelection";

afterEach(() => {
  cleanup();
  useDirectedWalkStore.setState({ walk: null });
});

describe("WalkHint", () => {
  it("shows nothing until a walk stands, then its trail, heading, pick, where Up goes and its reach", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("p", { id: "p", label: "Parent note", type: "note", active: true });
    brain.mutate.addNode("h", { id: "h", label: "Home", type: "note", active: true });
    useGraphStore.setState({ brain });
    const { container } = render(<WalkHint />);
    expect(container.textContent).toBe("");

    const at = (choices: { ids: string[]; edgeKeys: string[]; pick: number }, more: object = {}) =>
      act(() =>
        useDirectedWalkStore.setState({
          walk: { anchor: "a", heading: "forward", choices, trail: { nodeIds: ["a"], edgeKeys: [] }, depth: 1, hideRest: false, ...more },
        }),
      );
    at({ ids: ["l", "p"], edgeKeys: ["1", "2"], pick: 1 });
    expect(screen.getByRole("status").textContent).toBe("Forward · 2 of 2 · up: Parent note · reach 1");

    at({ ids: [], edgeKeys: [], pick: -1 });
    expect(screen.getByRole("status").textContent).toBe("No links forward, Down to turn back · reach 1");

    // After steps: the trail as a breadcrumb first, then the reach and Hidden.
    at({ ids: ["l"], edgeKeys: ["1"], pick: 0 }, { trail: { nodeIds: ["h", "p", "a"], edgeKeys: ["h-p", "p-a"] }, depth: 2, hideRest: true });
    expect(screen.getByRole("status").textContent).toBe("Home → Parent note → a · Forward · 1 of 1 · up: l · reach 2 · Hidden");
  });
});
