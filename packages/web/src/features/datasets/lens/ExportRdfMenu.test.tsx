// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { BlueprintLens } from "./BlueprintLens";
import { useLensStore } from "./lensStore";

import { getDatasetBlueprint } from "@/entities/blueprint/datasetBlueprint";
import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { buildPayload, buildSeedPayload } from "@/entities/query/lib/wikidataConnector/payload";
import { WIKIDATA_ENTITY_PREFIX, type SparqlRow } from "@/entities/query/lib/wikidataConnector/sparql";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { queryClient } from "@/shared/api/queryClient";

vi.mock("@/entities/query/lib/wikidataConnector/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/wikidataConnector/identity")>()),
  resolvePathLabels: vi.fn(async () => new Map([["Q5", "human"]])),
}));

vi.mock("@/entities/blueprint/datasetBlueprint", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/entities/blueprint/datasetBlueprint")>();
  return { ...original, getDatasetBlueprint: vi.fn(original.getDatasetBlueprint) };
});

const WD = "wikidata-live";
const ent = (id: string) => `${WIKIDATA_ENTITY_PREFIX}${id}`;
const row = (): SparqlRow => ({
  item: ent("Q7186"),
  prop: ent("P19"),
  propLabel: "place of birth",
  neighbor: ent("Q270"),
  neighborLabel: "Warsaw",
  neighborInstance: ent("Q515"),
  neighborInstanceLabel: "city",
  direction: "out",
});

let saved: { text: Promise<string>; fileName: string }[] = [];

beforeEach(() => {
  saved = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  URL.createObjectURL = vi.fn((blob: Blob) => {
    saved.push({ text: blob.text(), fileName: "" });
    return "blob:test";
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    saved[saved.length - 1]!.fileName = this.download;
  });
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useLensStore.setState({ open: false, focus: null, pins: {} });
  useSceneObstructionsStore.setState({ obstructions: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const choose = (format: string) => {
  fireEvent.pointerDown(screen.getByRole("button", { name: "Export as RDF" }), { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("menuitem", { name: format }));
};

const addMarieCurie = async () => {
  act(() => useSceneDataSourceStore.getState().attachSource(WD, "Wikidata", "wikidata"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        entities: {
          Q7186: {
            labels: { en: { value: "Marie Curie" } },
            claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }] },
          },
        },
      }),
    })),
  );
  const seed = await buildSeedPayload("Q7186", "run-0", WD);
  await act(() => useGraphStore.getState().ingest(seed, { sourceId: `${WD}:search` }));
  await act(() =>
    useGraphStore.getState().ingest(buildPayload([row()], "Q7186", "run-1", WD), { sourceId: `${WD}:expand-1` }),
  );
};

describe("Export as RDF", () => {
  it("saves a Wikidata Blueprint as Turtle, with Wikidata's own addresses, named for the Dataset", async () => {
    await addMarieCurie();
    render(<BlueprintLens />);
    act(() => useLensStore.getState().setOpen(true));
    choose("Turtle (.ttl)");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.fileName).toBe("Wikidata.ttl");
    const text = await saved[0]!.text;
    expect(text).toContain("wd:Q5");
    expect(text).toContain("wd:Q515");
    expect(text).toContain("wdt:P19");
  });

  it("saves it as RDF/XML (.owl) too", async () => {
    await addMarieCurie();
    render(<BlueprintLens />);
    act(() => useLensStore.getState().setOpen(true));
    choose("RDF/XML (.owl)");
    expect(saved[0]!.fileName).toBe("Wikidata.owl");
    const text = await saved[0]!.text;
    expect(text).toContain("<rdf:RDF");
    expect(text).toContain("http://www.wikidata.org/entity/Q5");
    expect(text).toContain("http://www.wikidata.org/entity/Q515");
    expect(text).toContain("http://www.wikidata.org/prop/direct/P19");
  });

  it("exports an imported Dataset too, under its file's name", async () => {
    await importGraphFile({
      name: "engine.json",
      text: JSON.stringify({
        nodes: [
          { id: "a", label: "A", type: "Part" },
          { id: "b", label: "B", type: "Part" },
        ],
        links: [{ source: "a", target: "b", relation: "touches" }],
      }),
    });
    render(<BlueprintLens />);
    act(() => useLensStore.getState().setOpen(true));
    choose("Turtle (.ttl)");
    expect(saved[0]!.fileName).toBe("engine.ttl");
    expect(await saved[0]!.text).toContain("Part");
  });

  it("shows the failure toast when the file cannot be written", async () => {
    await addMarieCurie();
    render(<BlueprintLens />);
    act(() => useLensStore.getState().setOpen(true));
    vi.mocked(getDatasetBlueprint).mockReturnValueOnce({} as never);
    choose("Turtle (.ttl)");
    expect(saved).toHaveLength(0);
    expect(toast.error).toHaveBeenCalledWith("Could not export the Blueprint of Wikidata.");
  });
});
