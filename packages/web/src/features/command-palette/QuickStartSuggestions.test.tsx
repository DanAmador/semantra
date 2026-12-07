// @vitest-environment jsdom
import { LEAN_READY_MAPPING } from "@semantra/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Stable references (via vi.hoisted) so the runner's callbacks keep identity
// across renders; a fresh object per render would churn the buildSuggestions
// memo → setState-in-effect loop (the real useStructuralRunner is memoized).
const mocks = vi.hoisted(() => ({
  runQueryCommand: vi.fn().mockResolvedValue(undefined),
  importSample: vi.fn().mockResolvedValue(null),
  runner: {
    state: { status: "idle" as const },
    runRag: () => {},
    runSemantic: () => {},
    importResults: () => {},
    reset: () => {},
  },
}));
const runQueryCommandMock = mocks.runQueryCommand;
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => mocks.runQueryCommand(...args),
}));
vi.mock("@/features/datasets/model/useGraphImport", () => ({
  useGraphImport: () => ({ pending: null, importSample: mocks.importSample }),
}));
vi.mock("@/entities/query/lib/useStructuralRunner", () => ({
  useStructuralRunner: () => mocks.runner,
}));

import { QuickStartSuggestions } from "./QuickStartSuggestions";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { MAP_OF_MATH_SAMPLE } from "@/features/datasets/model/sampleGraphs";


const renderIt = (onDispatched = vi.fn(), withMapOfMath = false) => {
  render(<QuickStartSuggestions sourceId="wd1" onDispatched={onDispatched} withMapOfMath={withMapOfMath} />);
  return onDispatched;
};

const pathCardButtons = () =>
  screen.getAllByRole("button").filter((b) => (b.textContent ?? "").includes("→"));

describe("QuickStartSuggestions (EL4)", () => {
  // Register connectors so connectorRegistry.all() can resolve the path-capable
  // connector (Wikidata) by capability, not by literal.
  beforeAll(async () => {
    await import("@/entities/query/lib/connectors");
  });
  beforeEach(() => {
    runQueryCommandMock.mockClear();
    mocks.importSample.mockClear();
    useSceneDataSourceStore.getState().attachSource("wd1", "Wikidata", "wikidata");
  });
  afterEach(() => {
    cleanup();
    useSceneDataSourceStore.getState().clearAll();
  });

  it("renders the quick-start cards from the registered connectors", () => {
    renderIt();
    expect(screen.getByText("Paths through Wikidata")).toBeTruthy();
    expect(pathCardButtons().length).toBeGreaterThan(0);
  });

  it("dispatches the command and yields the surface on click", () => {
    const onDispatched = renderIt();
    fireEvent.mouseDown(pathCardButtons()[0]);
    expect(runQueryCommandMock).toHaveBeenCalledTimes(1);
    expect(onDispatched).toHaveBeenCalledTimes(1);
  });

  // /sources retired (#177): with no sources yet, the way in is the Datasets drawer's Add data.
  it("opens the Datasets drawer when there are no sources yet, and yields the surface", () => {
    useSceneDataSourceStore.getState().clearAll();
    try {
      const onDispatched = renderIt();
      fireEvent.mouseDown(screen.getByRole("button", { name: "Add data" }));
      expect(useDatasetsDrawerStore.getState().open).toBe(true);
      expect(onDispatched).toHaveBeenCalledTimes(1);
    } finally {
      useDatasetsDrawerStore.setState({ open: false });
    }
  });

  // lean-math: the ⌘K pop-up leads with the map of math, since the empty Scene's card that offers it is hidden then.
  describe("the map of math", () => {
    const mapCard = () => screen.queryByRole("button", { name: /Map of math/ });

    it("is left out unless the host asks for it, so the empty Scene's card never shows it twice", () => {
      renderIt();
      expect(mapCard()).toBeNull();
    });

    it("opens the bundled map with the Lean mapping and yields the surface", () => {
      const onDispatched = renderIt(vi.fn(), true);
      fireEvent.click(mapCard()!);
      expect(mocks.importSample).toHaveBeenCalledWith(MAP_OF_MATH_SAMPLE, { readWith: LEAN_READY_MAPPING.id });
      expect(onDispatched).toHaveBeenCalledTimes(1);
    });

    it("is offered with no data attached too, above Add data", () => {
      useSceneDataSourceStore.getState().clearAll();
      renderIt(vi.fn(), true);
      expect(mapCard()).not.toBeNull();
      expect(screen.getByRole("button", { name: "Add data" })).toBeTruthy();
    });
  });
});
