// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const overview = vi.hoisted(() => ({ datasets: [] as unknown[] }));
vi.mock("./useWorkspaceOverview", () => ({
  useWorkspaceOverview: () => ({
    figures: { datasets: 10, imported: 10, live: 0, hidden: 0, nodes: 0, links: 0, queries: 0, timelines: 0 },
    inScene: 10,
    datasets: overview.datasets,
  }),
}));
vi.mock("@/features/scene/saved/useSaveWorkspace", () => ({
  useSaveWorkspace: () => ({ save: vi.fn(), dialogOpen: false, setDialogOpen: vi.fn() }),
}));
vi.mock("@/features/shell/workbench/Workbench", () => ({
  Workbench: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import { filterDatasets } from "./datasetFilter";
import { workspaceOverview, type DatasetCardModel } from "./overviewModel";
import { WorkspaceOverview } from "./WorkspaceOverview";

const card = (n: number): DatasetCardModel => ({
  sourceId: `d${n}`,
  name: `Dataset ${n}`,
  tone: "#888",
  type: "Imported",
  hidden: false,
  readBy: null,
  files: [],
  bundledSample: false,
  counts: { nodes: 5, links: 1, kinds: 1, relations: 0 },
  capabilities: [],
  tools: [],
  blueprint: { title: `Dataset ${n}`, kinds: [{ key: "k", name: "k", count: 5 }], relations: [] },
  row: { sourceId: `d${n}`, name: `Dataset ${n}`, type: "Imported", tone: "#888", nodeCount: 5, linkCount: 1, loadQueryId: null, loadEnabled: true, datasetId: null },
});

const observed: Element[] = [];
let reveal: (node: Element) => void = () => {};

beforeEach(() => {
  observed.length = 0;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {
        reveal = () => this.cb([{ isIntersecting: true }]);
      }
      observe = (node: Element) => void observed.push(node);
      disconnect = () => {};
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderOverview = () =>
  render(
    <MemoryRouter>
      <WorkspaceOverview />
    </MemoryRouter>,
  );

describe("the overview with many Datasets (#219)", () => {
  it("shows a filter above eight Datasets, and draws no map until its card is scrolled into view", () => {
    overview.datasets = Array.from({ length: 10 }, (_, i) => card(i + 1));
    const { container } = renderOverview();
    expect(screen.getByRole("searchbox", { name: "Filter Datasets" })).toBeTruthy();
    expect(container.querySelectorAll("[data-dataset-card]")).toHaveLength(10);
    expect(container.querySelectorAll("[data-blueprint-face]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-blueprint-pending]")).toHaveLength(10);
    act(() => reveal(observed[0]!));
    expect(container.querySelectorAll("[data-blueprint-face]").length).toBeGreaterThan(0);
  });

  it("filters the cards by name", () => {
    overview.datasets = Array.from({ length: 10 }, (_, i) => card(i + 1));
    const { container } = renderOverview();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dataset 10" } });
    expect(container.querySelectorAll("[data-dataset-card]")).toHaveLength(1);
  });

  it("shows no filter for eight Datasets or fewer", () => {
    overview.datasets = Array.from({ length: 8 }, (_, i) => card(i + 1));
    renderOverview();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("filterDatasets ignores case and surrounding space", () => {
    expect(filterDatasets([{ name: "Wikidata" }, { name: "Engine" }], "  WIKI ")).toEqual([{ name: "Wikidata" }]);
  });

  it("puts Datasets with nodes before empty ones, keeping arrival order within each", () => {
    const rows = [
      { sourceId: "wd", name: "Wikidata", nodeCount: 0 },
      { sourceId: "a", name: "A", nodeCount: 3 },
      { sourceId: "b", name: "B", nodeCount: 4 },
    ].map((r) => ({ ...r, type: "Live" as const, tone: "#000", linkCount: 0, loadQueryId: null, loadEnabled: true, datasetId: null }));
    const model = workspaceOverview({
      rows,
      sources: new Map(),
      imported: new Map(),
      sceneBlueprints: new Map(),
      library: [],
      capabilitiesOf: () => [],
      isBundledSample: () => false,
      queries: [],
      sequences: [],
    });
    expect(model.datasets.map((d) => d.sourceId)).toEqual(["a", "b", "wd"]);
  });
});
