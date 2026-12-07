// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const node = vi.hoisted(() => ({
  id: "ada",
  attributes: { id: "ada", label: "Ada Lovelace", type: "Person", properties: {} },
  edges: [
    { key: "e1", attributes: { label: "knew" }, otherNodeId: "charles", otherNodeLabel: "Charles", direction: "outgoing" as const },
    { key: "e2", attributes: { label: "knew" }, otherNodeId: "mary", otherNodeLabel: "Mary", direction: "outgoing" as const },
  ],
}));
vi.mock("./useInspectedNodeDetails", () => ({
  useGraphRevision: () => 0,
  useInspectedNodeDetails: () => ({ selectedNodes: [node], activeNode: node }),
}));

import { NodeDetailsPanel } from "./NodeDetailsPanel";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

beforeEach(() => {
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().brain.mutate.addNode("ada", { ...node.attributes, active: true } as never);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Inspector of a selected node (quiet-scene 134)", () => {
  it("is one page with no tabs: properties, links, then source, with the kind under the title", () => {
    render(<NodeDetailsPanel panelId="node-details" />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    const sections = ["Properties", "Links", "Source"].map((name) => screen.getByRole("region", { name }));
    sections.slice(1).forEach((section, index) => {
      expect(sections[index]!.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeTruthy();
    expect(screen.getByText("Person")).toBeTruthy();
    // Links are grouped by relation, with the count.
    expect(screen.getByRole("region", { name: "Knew" }).querySelector("h4")?.textContent).toBe("Knew2");
  });

  it("carries no caption in its header: the node's title says what it shows", () => {
    render(<NodeDetailsPanel panelId="node-details" />);
    expect(screen.queryByText("Inspect the selected node")).toBeNull();
  });

  it("copies the id from the title's menu, and shows no id beside the title", () => {
    render(<NodeDetailsPanel panelId="node-details" />);
    expect(screen.queryByText("ada")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ada Lovelace" }));
    expect(screen.getByRole("button", { name: "Copy id" })).toBeTruthy();
    expect(screen.getByText("ada")).toBeTruthy();
  });
});
