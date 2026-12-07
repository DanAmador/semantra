// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SelectionChip } from "./SelectionChip";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import type { DetailNode } from "@/features/scene/panels/modules/NodeDetails/useInspectedNodeDetails";

const node = (id: string, label: string) =>
  ({ id, attributes: { id, label, type: "Part" }, edges: [] }) as unknown as DetailNode;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
  const brain = createGraphologyBrain();
  for (const [id, label] of [["frame", "Frame"], ["fork", "Fork"], ["wheel", "Wheel"]] as const) {
    brain.mutate.addNode(id, { id, label, type: "Part", active: true });
  }
  brain.mutate.addEdge("frame-fork", "frame", "fork", { id: "frame-fork", source: "frame", target: "fork", type: "contact", active: true });
  brain.mutate.addEdge("fork-wheel", "fork", "wheel", { id: "fork-wheel", source: "fork", target: "wheel", type: "contact", active: true });
  useGraphStore.setState({ brain });
});
afterEach(() => {
  cleanup();
  clearSelection("all");
  useInteractivePathStore.getState().deactivate();
});

describe("the selection chip: the selection's parts, and its path", () => {
  it("lists the parts in the order they were picked, a Group with its count", () => {
    selectNode("wheel", "replace");
    selectNode(["frame", "fork"], "add", { kind: "group", label: "Front" });
    const { container } = render(<SelectionChip node={node("wheel", "Wheel")} selectedCount={3} />);
    expect(container.querySelector("[data-selection-parts]")?.textContent).toBe("Wheel → Front (2)");
  });

  it("its Path button (P) makes the path through them a Query of its own", () => {
    selectNode("frame", "replace");
    selectNode("wheel", "add");
    render(<SelectionChip node={node("frame", "Frame")} selectedCount={2} />);
    const button = screen.getByRole("button", { name: "Path" });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("P");
    fireEvent.click(button);
    const paths = useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("path:"));
    expect(paths.map((query) => query.label)).toEqual(["Path: Frame → Wheel"]);
  });

  it("for one node, shows its kind and starts a path from it", () => {
    selectNode("frame", "replace");
    const { container } = render(<SelectionChip node={node("frame", "Frame")} selectedCount={1} />);
    expect(container.querySelector("[data-selection-parts]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Path" }));
    expect(useInteractivePathStore.getState().startNodeId).toBe("frame");
  });
});
