// @vitest-environment jsdom
import { readVault } from "@semantra/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const activeNodeRef = vi.hoisted(() => ({
  current: {
    id: "ada",
    attributes: { id: "ada", label: "Ada Lovelace", type: "Person", properties: {} as Record<string, unknown> },
    edges: [
      { key: "e1", attributes: { label: "knew" }, otherNodeId: "charles", otherNodeLabel: "Charles", direction: "outgoing" as const },
      { key: "e2", attributes: { label: "knew" }, otherNodeId: "mary", otherNodeLabel: "Mary", direction: "outgoing" as const },
    ],
  },
}));
vi.mock("./useInspectedNodeDetails", () => ({
  useGraphRevision: () => 0,
  useInspectedNodeDetails: () => ({ selectedNodes: [activeNodeRef.current], activeNode: activeNodeRef.current }),
}));

import { NodeDetailsPanel } from "./NodeDetailsPanel";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

const defaultNode = () => ({
  id: "ada",
  attributes: { id: "ada", label: "Ada Lovelace", type: "Person", properties: {} as Record<string, unknown> },
  edges: [
    { key: "e1", attributes: { label: "knew" }, otherNodeId: "charles", otherNodeLabel: "Charles", direction: "outgoing" as const },
    { key: "e2", attributes: { label: "knew" }, otherNodeId: "mary", otherNodeLabel: "Mary", direction: "outgoing" as const },
  ],
});

beforeEach(() => {
  activeNodeRef.current = defaultNode();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().brain.mutate.addNode("ada", { ...activeNodeRef.current.attributes, active: true } as never);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Inspector of a selected node (quiet-scene 134, ui-audit 367)", () => {
  it("is one page with no tabs: properties, links, source, then closed Ids at the foot", () => {
    render(<NodeDetailsPanel panelId="node-details" />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    const sections = ["Properties", "Links", "Source", "Ids"].map((name) => screen.getByRole("region", { name }));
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

  it("shows plain property rows and keeps Predicate, Object and Imported Dataset Id hidden until Ids is opened", () => {
    const [vaultNote] = readVault("vault", [
      { path: "Travel/Lisbon.md", text: "A sunny coastal city.", size: 21, modified: Date.UTC(2026, 11, 23, 10, 54) },
    ]).nodes;
    const datasetId = "imported-small-vault-1w69oao";
    const sceneId = `${datasetId}:Travel/Lisbon.md`;
    activeNodeRef.current = {
      id: sceneId,
      attributes: {
        id: sceneId,
        label: vaultNote.label,
        type: "note",
        properties: {
          ...vaultNote,
          sourceId: datasetId,
          importedDatasetId: datasetId,
          externalId: "Travel/Lisbon.md",
          provenanceRunIds: ["import-1"],
        },
      },
      edges: [],
    };
    useGraphStore.getState().brain.mutate.addNode(sceneId, { ...activeNodeRef.current.attributes, active: true } as never);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<NodeDetailsPanel panelId="node-details" />);

    // No storage headings anywhere in Properties, and Imported Dataset Id stays hidden while Ids is closed.
    expect(screen.queryByText(/Predicate/i)).toBeNull();
    expect(screen.queryByText(/\bObject\b/)).toBeNull();
    expect(screen.queryByText("Imported Dataset Id")).toBeNull();
    expect(screen.queryByText(datasetId)).toBeNull();

    // Plain property rows are visible immediately.
    const propsRegion = screen.getByRole("region", { name: "Properties" });
    expect(within(propsRegion).getByText("Path")).toBeTruthy();
    expect(within(propsRegion).getByText("Travel/Lisbon.md")).toBeTruthy();

    // Ids section starts closed at the foot; opening it reveals Imported Dataset Id with a copy button.
    const idsToggle = screen.getByRole("button", { name: "Ids" });
    expect(idsToggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(idsToggle);
    expect(idsToggle.getAttribute("aria-expanded")).toBe("true");

    const idsRegion = screen.getByRole("region", { name: "Ids" });
    expect(within(idsRegion).getByText("Node Id")).toBeTruthy();
    expect(within(idsRegion).getByText("Imported Dataset Id")).toBeTruthy();
    expect(within(idsRegion).getAllByText(datasetId).length).toBeGreaterThan(0);

    fireEvent.click(within(idsRegion).getByRole("button", { name: "Copy Imported Dataset Id" }));
    expect(writeText).toHaveBeenCalledWith(datasetId);
  });
});
