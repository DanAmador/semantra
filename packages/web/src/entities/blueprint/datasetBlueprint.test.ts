// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getDatasetBlueprint, useDatasetBlueprint } from "./datasetBlueprint";

import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";

const SAMPLE_NAME = "obsidian-library-linker.graph.json";
// `__dirname`, not `import.meta.url`: under jsdom the module URL is an http URL.
const SAMPLE_TEXT = readFileSync(
  resolve(__dirname, "../../../public/samples/obsidian-library-linker.graph.json"),
  "utf8",
);

const importSample = () =>
  importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
});

afterEach(cleanup);

describe("getDatasetBlueprint", () => {
  it("has nothing for a dataset that is not loaded", () => {
    expect(getDatasetBlueprint("imported-nothing-here")).toBeUndefined();
  });

  it("gives an imported file's Blueprint", () => {
    const { sourceId } = importSample();
    const blueprint = getDatasetBlueprint(sourceId);
    expect(blueprint?.kinds.reduce((sum, kind) => sum + kind.count, 0)).toBe(393);
    expect(blueprint?.relations.find((relation) => relation.name === "contains")).toMatchObject({
      character: "containment",
    });
  });

  it("recomputes it on re-import and after a reload empties the session", () => {
    const { sourceId } = importSample();
    const first = getDatasetBlueprint(sourceId);

    importSample();
    const reimported = getDatasetBlueprint(sourceId);
    expect(reimported).not.toBe(first);
    expect(reimported).toEqual(first);

    // A reload empties the session; restore re-imports the same file (#111).
    useImportedDatasetStore.getState().clear();
    expect(getDatasetBlueprint(sourceId)).toBeUndefined();
    importSample();
    expect(getDatasetBlueprint(sourceId)).toEqual(first);
  });

  it("forgets it when the file is removed", () => {
    const { sourceId } = importSample();
    importedConnector.fileImport.remove(sourceId);
    expect(getDatasetBlueprint(sourceId)).toBeUndefined();
  });
});

describe("useDatasetBlueprint", () => {
  it("follows the dataset as it is imported and removed", () => {
    const { sourceId } = importSample();
    useImportedDatasetStore.getState().clear();

    const { result } = renderHook(() => useDatasetBlueprint(sourceId));
    expect(result.current).toBeUndefined();

    act(() => {
      importSample();
    });
    expect(result.current?.kinds.map((kind) => kind.name)).toEqual([
      "code",
      "concept",
      "rationale",
      "document",
    ]);

    act(() => {
      importedConnector.fileImport.remove(sourceId);
    });
    expect(result.current).toBeUndefined();
  });

  it("keeps the same object between renders", () => {
    const { sourceId } = importSample();
    const { result, rerender } = renderHook(() => useDatasetBlueprint(sourceId));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it("has nothing without a dataset id", () => {
    importSample();
    const { result } = renderHook(() => useDatasetBlueprint(null));
    expect(result.current).toBeUndefined();
  });
});
